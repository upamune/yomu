import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { apply, configure, ingest } from "../services/host/library.ts";
import { prepareNext, recoverBriefs } from "../services/ai/brief.ts";
import { translate } from "../services/ai/translate.ts";
import { bridgeJob, invoke } from "../services/ai/chat.ts";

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
