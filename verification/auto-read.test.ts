import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { apply, configure, ingest } from "../services/host/library.ts";
import { prepareNext, recoverBriefs } from "../services/ai/brief.ts";
import { translate } from "../services/ai/translate.ts";
import { profile, savedRoute, modelFor } from "../services/ai/profiles.ts";
import { ask, bridgeJob, invoke } from "../services/ai/chat.ts";
import { buildBriefing } from "../services/ai/briefing.ts";

process.env.YOMU_MOCK = "1";
const source = {
  id: "s",
  title: "fixture",
  url: "https://example.org/rss",
  folder: "news",
  extraFolders: ["tech"],
  status: "正常",
  render: false,
  blocked: false,
  muted: false,
};
const rss = { provider: "mock", feeds: ["s"], folders: ["tech"] };
const item = (guid: string, paragraphs = ["one", "two"]) => ({
  guid,
  title: guid,
  url: "https://example.org/" + guid,
  paragraphs,
  partial: false,
  tags: [],
  published: 1,
});
const feed = { title: "news", items: [item("story")] };
function fixture() {
  const db = new Store();
  db.put("sources", source);
  return db;
}
test("RSS scope is opt-in, uses feed or any folder, and does not save, rank, read or call twice", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  configure(db, { rss, enabled: false });
  for (const s of [
    source,
    { ...source, id: "extra" },
    { ...source, id: "other", extraFolders: [] },
    { ...source, id: "blocked", blocked: true },
    { ...source, id: "single", single: true },
  ]) {
    db.put("sources", s);
    ingest(db, s, feed);
  }
  const calls: string[] = [];
  while (
    await prepareNext(db, async (...args) => {
      assert.ok(!db.db.isTransaction);
      calls.push(args[4]);
      return invoke(...args);
    })
  ) {}
  assert.deepEqual(calls, ["BRIEF", "TRANSLATE", "BRIEF", "TRANSLATE"]);
  const articles = db.all("articles");
  assert.deepEqual(
    articles
      .filter((a) => a.rss)
      .map((a) => a.sourceId)
      .sort(),
    ["extra", "s"],
  );
  assert.ok(articles.every((a) => !a.read && !a.saved && !a.reading));
  const a = articles.find((a) => a.sourceId === "s")!;
  assert.equal(a.rss?.status, "ready");
  assert.deepEqual(a.rss?.translation, ["確認訳　one", "確認訳　two"]);
  assert.equal(a.rss?.summary, "one");
  const prepared = await translate(
    db,
    { articleId: a.id, revision: a.revision, provider: "mock" },
    async () => assert.fail("already prepared"),
  );
  assert.deepEqual(prepared.paragraphs, a.rss?.translation);
  assert.equal(ingest(db, source, feed), 0);
  assert.equal(await prepareNext(db), false);
  configure(db, { later: { minimum: 0, provider: "mock" } });
  apply(db, "test", [
    {
      id: randomUUID(),
      target: a.id,
      field: "saved",
      value: true,
      base: a.version,
    },
  ]);
  assert.equal(await prepareNext(db), false);
  assert.equal(db.article(a.id).rss?.summary, "one");
});
test("unread backfill is one-shot, respects existing read state and retries failures only on request", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  ingest(db, source, { title: "news", items: [item("one"), item("two")] });
  const [a, b] = db.all("articles");
  a.read = true;
  db.put("articles", a);
  configure(db, { rss });
  assert.equal(await prepareNext(db), false);
  configure(db, { rss, prepareUnread: true });
  assert.equal(db.article(a.id).rss, undefined);
  assert.equal(db.article(b.id).rss?.status, "queued");
  assert.ok(!("prepareUnread" in db.settings));
  await prepareNext(db, async () => {
    throw Error();
  });
  assert.equal(db.article(b.id).rss?.status, "failed");
  assert.equal(await prepareNext(db), false);
  configure(db, { rss, prepareUnread: true });
  await prepareNext(db);
  assert.equal(db.article(b.id).rss?.status, "ready");
});
test("cancel in flight, discard stale results, recover crashes and regenerate revisions", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  configure(db, { rss });
  ingest(db, source, feed);
  const [a] = db.all("articles");
  await prepareNext(db, async (...args) => {
    configure(db, { rss: { ...rss, provider: "" } });
    return invoke(...args);
  });
  assert.equal(db.article(a.id).rss, undefined);
  configure(db, { rss, prepareUnread: true });
  await prepareNext(db, async (...args) => {
    recoverBriefs(db);
    return invoke(...args);
  });
  assert.equal(db.article(a.id).rss?.status, "failed");
  ingest(db, source, { ...feed, items: [item("story", ["revised"])] });
  await prepareNext(db);
  assert.equal(db.article(a.id).rss?.summary, "revised");
  assert.equal(db.article(a.id, 1).rss, undefined);
});
test("full text and multi-batch translation preserve paragraph indexes before saving", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  configure(db, { rss });
  const c = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<html><article><p>First</p><p>" +
        "a".repeat(3999) +
        "🍏" +
        "b".repeat(50) +
        "</p><p>Last</p></article></html>",
    ),
  }));
  ingest(db, source, { ...feed, items: [{ ...item("story"), partial: true }] });
  assert.equal(await prepareNext(db), false);
  assert.equal(await c.expandNext(), true);
  assert.equal(await prepareNext(db), true);
  const [a] = db.all("articles");
  assert.ok(!a.saved && !a.read && a.content === "full");
  assert.deepEqual(
    a.rss?.translation?.map((s) => s.replaceAll("確認訳　", "")),
    a.paragraphs,
  );
});

test("leaving a folder or blocking the source revokes queued work before the bridge can claim it", async (t) => {
  const db = fixture();
  process.env.YOMU_BRIDGE_PROVIDERS = "ollama";
  t.after(() => {
    delete process.env.YOMU_BRIDGE_PROVIDERS;
    db.db.close();
  });
  configure(db, { rss: { ...rss, feeds: [], provider: "ollama" } });
  ingest(db, source, feed);
  const [article] = db.all("articles");
  const waiting = prepareNext(db);
  assert.ok(db.one("SELECT id FROM ai_jobs"));
  apply(db, "test", [
    {
      id: randomUUID(),
      field: "folder",
      target: source.id,
      base: 0,
      value: ["news"],
    },
  ]);
  assert.deepEqual(bridgeJob(db, "ollama"), {});
  await waiting;
  assert.equal(db.article(article.id).rss, undefined);
  configure(db, { rss, prepareUnread: true });
  const calls: string[] = [];
  await prepareNext(db, async (...args) => {
    calls.push(args[4]);
    apply(db, "test", [
      {
        id: randomUUID(),
        field: "blocked",
        target: source.id,
        base: 0,
        value: true,
      },
    ]);
    return invoke(...args);
  });
  assert.deepEqual(calls, ["BRIEF"]);
  assert.equal(db.article(article.id).rss, undefined);
});

test("a subscription starts with all OPML folders for its first batch", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  configure(db, { rss: { ...rss, feeds: [] } });
  const collector = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<rss><channel><title>Test</title><item><guid>123</guid><title>Example</title><description>first</description></item></channel></rss>",
    ),
  }));
  await collector.subscribe(
    { url: "https://example.org/another", folder: "news" },
    { remaining: 20 },
    ["tech"],
  );
  assert.equal(db.all("articles")[0].rss?.status, "queued");
});

test("use-specific routing shares profiles, pins both RSS targets and keys translation caches by model", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  const provider = "mock";
  const model = (id: string) => ({ id, name: id, model: id, provider });
  const ai = {
    revision: 0,
    profiles: ["fast", "long", "reader"].map(model),
    assignments: {
      rssSummary: "fast",
      rssTranslation: "long",
      translation: "reader",
      article: "fast",
      library: "long",
      edition: "long",
      laterSummary: "fast",
    },
  };
  configure(db, { rss, ai });
  ingest(db, source, feed);
  const calls: string[] = [];
  const call: typeof invoke = async (...args) => {
    calls.push(args[4] + "/" + args[6]);
    return invoke(...args);
  };
  await prepareNext(db, call);
  const [a] = db.all("articles");
  const request = { provider, articleId: a.id, revision: a.revision };
  await translate(db, request, call);
  await translate(db, request, call);
  const question = { provider, question: "質問", articleIds: [a.id] };
  for (const usage of ["article", "library"])
    await ask(db, { ...question, usage }, "CHAT", call);
  const briefing = await buildBriefing(
    db,
    [{ articleId: a.id, revision: a.revision, title: a.title }],
    call,
  );
  assert.equal(briefing.generated, true);
  assert.ok(briefing.topics.length > 0);
  assert.deepEqual(calls, [
    "BRIEF/fast",
    "TRANSLATE/long",
    "TRANSLATE/reader",
    "CHAT/fast",
    "CHAT/long",
    "EDITION/long",
  ]);
  assert.equal(db.all("messages").length, 4);
  configure(db, {
    ai: {
      ...ai,
      revision: 1,
      assignments: { ...ai.assignments, translation: "fast" },
    },
    rss: { ...rss, provider: "" },
    later: { minimum: 0, provider },
  });
  await translate(db, request, call);
  assert.equal(calls.at(-1), "TRANSLATE/fast");
  ingest(db, source, { title: "other", items: [item("two")] });
  const b = db.all("articles").find((r) => r.id !== a.id)!;
  apply(db, "test", [
    {
      id: randomUUID(),
      target: b.id,
      field: "saved",
      value: true,
      base: b.version,
    },
  ]);
  await prepareNext(db, call);
  assert.equal(db.article(b.id).reading?.brief?.model, "fast");
  assert.equal(calls.at(-1), "BRIEF/fast");
});
test("briefing route follows the edition profile and invoke rejects a stale route", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  const provider = "mock";
  const model = (id: string) => ({ id, name: id, model: id, provider });
  const ai = {
    revision: 0,
    profiles: [model("brief"), model("other")],
    assignments: { edition: "brief" },
  };
  configure(db, { ai });
  ingest(db, source, feed);
  const [a] = db.all("articles");
  const items = [{ articleId: a.id, revision: a.revision, title: a.title }];
  await assert.rejects(() =>
    invoke(
      db,
      provider,
      { system: "", user: "{}" },
      [
        {
          articleId: a.id,
          revision: a.revision,
          paragraph: 0,
          quote: "one",
        },
      ],
      "EDITION",
      { edition: true },
      "other",
    ),
  );
  const stale = await buildBriefing(db, items, async (...args) => {
    configure(db, {
      ai: { ...ai, revision: 1, assignments: { edition: "other" } },
    });
    return invoke(...args);
  });
  assert.equal(stale.generated, false);
  configure(db, {
    ai: { ...ai, revision: 2, assignments: { edition: "other" } },
  });
  const current = await buildBriefing(db, items);
  assert.equal(current.generated, true);
  assert.equal(current.topics[0].articleIds[0], a.id);
});

test("profile updates reject stale edits, unknown IDs and unsafe models, and stop superseded automatic jobs", async (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  const profile = { id: "rss", name: "高速", provider: "mock", model: "first" };
  const ai = {
    revision: 0,
    profiles: [profile],
    assignments: { rssSummary: "rss" },
  };
  for (const model of ["--debug", "/etc", "a b", "x\ny", "a/../b"])
    assert.throws(() =>
      configure(db, { ai: { ...ai, profiles: [{ ...profile, model }] } }),
    );
  assert.throws(() => configure(db, { ai: { ...ai, profiles: [] } }));
  configure(db, { rss, ai });
  assert.throws(() => configure(db, { ai }), /他の端末/);
  ingest(db, source, feed);
  let calls = 0;
  await prepareNext(db, async (...args) => {
    calls++;
    configure(db, {
      ai: { ...ai, revision: 1, profiles: [{ ...profile, model: "second" }] },
    });
    return invoke(...args);
  });
  assert.equal(calls, 1);
  assert.equal(db.all("articles")[0].rss, undefined);
});

test("independent RSS providers never send either task to the other destination", async (t) => {
  const db = fixture();
  const old = { ...process.env };
  t.after(() => {
    db.db.close();
    process.env = old;
  });
  process.env.YOMU_BRIDGE_PROVIDERS = "claude";
  const ai = {
    revision: 0,
    profiles: [
      { id: "s", name: "要約", provider: "claude", model: "brief-test" },
      { id: "t", name: "訳文", provider: "mock", model: "translation-test" },
    ],
    assignments: { rssSummary: "s", rssTranslation: "t" },
  };
  configure(db, { rss, ai });
  ingest(db, source, feed);
  const requests: string[][] = [];
  await prepareNext(
    db,
    async (db, provider, prompt, refs, purpose, _work, model) => {
      requests.push([provider, purpose, model!]);
      return invoke(db, "mock", prompt, refs, purpose);
    },
  );
  assert.deepEqual(requests, [
    ["claude", "BRIEF", "brief-test"],
    ["mock", "TRANSLATE", "translation-test"],
  ]);
  assert.equal(db.all("articles")[0].rss?.status, "ready");
  delete process.env.YOMU_BRIDGE_PROVIDERS;
  delete process.env.YOMU_CLAUDE_CLI;
  ingest(db, source, { title: "news", items: [item("next")] });
  await prepareNext(db, async () => {
    requests.push(["unexpected"]);
    throw new Error();
  });
  assert.equal(requests.length, 2);
  assert.equal(
    db.all("articles").find((a) => a.title === "next")?.rss?.status,
    "failed",
  );
});

test("default routes unassigned text uses but never starts delivery, selection or automatic generation", (t) => {
  const db = fixture();
  t.after(() => db.db.close());
  const ai = {
    revision: 0,
    profiles: ["quick", "full"].map((id) => ({
      id,
      name: id,
      provider: "mock",
      model: id,
    })),
    assignments: { default: "quick", article: "full" },
  };
  const settings = configure(db, { ai });
  assert.equal(modelFor(settings, "article", "mock"), "full");
  assert.equal(modelFor(settings, "article", "ollama"), undefined);
  for (const use of [
    "library",
    "translation",
    "rssSummary",
    "rssTranslation",
    "laterSummary",
  ] as const)
    assert.equal(modelFor(settings, use, "mock"), "quick");
  assert.equal(profile(settings, "edition"), undefined);
  assert.equal(profile(settings, "selection"), undefined);
  assert.equal(savedRoute(settings), undefined);
  ingest(db, source, { ...feed, items: [item("off")] });
  assert.equal(db.all("articles")[0].rss, undefined);
  const on = configure(db, { rss, later: { minimum: 0, provider: "mock" } });
  assert.equal(savedRoute(on)?.model, "quick");
  ingest(db, source, { ...feed, items: [item("on")] });
  const queued = db.all("articles").find((a) => a.title === "on");
  assert.equal(queued?.rss?.model, "quick");
  assert.equal(queued?.rss?.summaryModel, "quick");
  assert.throws(() =>
    configure(db, {
      ai: { ...ai, revision: 1, assignments: { default: "missing" } },
    }),
  );
  const reset = configure(db, {
    ai: { ...ai, revision: 1, assignments: { article: "full" } },
  });
  assert.equal(modelFor(reset, "translation", "mock"), undefined);
  assert.equal(modelFor(reset, "article", "mock"), "full");
});
