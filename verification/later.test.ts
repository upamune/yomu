import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { createSiteFetcher } from "../services/host/net.ts";
import { apply, configure, ingest } from "../services/host/library.ts";
import { prepareNext, recoverBriefs } from "../services/ai/brief.ts";
import { bridgeJob, completeJob } from "../services/ai/chat.ts";
import {
  scheduleSavedTranslation,
  translationJob,
} from "../services/ai/translation-jobs.ts";
import { rankLater } from "../services/host/later.ts";
import type { Article, Source } from "../packages/contracts/api.ts";
process.env.YOMU_MOCK = "1";

const url = "https://example.org/story";
const page = (db: Store) =>
  new Collector(db, async (href) => {
    assert.equal(db.db.isTransaction, false);
    return {
      url: href,
      status: 200,
      headers: {},
      bytes: Buffer.from(
        "<html><title>test</title><nav>hidden</nav><article><h1>海の向こう</h1><p>ひとつめ。</p><script>bad()</script><p>二つめ。</p></article></html>",
      ),
    };
  });
const source: Source = {
  id: "rss",
  title: "旅",
  url: url + "/feed",
  blocked: false,
  muted: false,
  folder: "",
  render: false,
  status: "正常",
};
const item = (guid: string, title = "旅の途中") => ({
  guid,
  title,
  url: url + "/" + guid,
  partial: false,
  paragraphs: ["海へ向かう。"],
  tags: ["旅"],
  published: 1,
});
function change(db: Store, a: Article, value: boolean) {
  return apply(db, "test", [
    {
      target: a.id,
      id: randomUUID(),
      field: "saved",
      base: db.article(a.id).version,
      value,
    },
  ]);
}
test("save a single page without polling, double events or implicit AI", async () => {
  const db = new Store();
  const c = page(db);
  const [a, b] = await Promise.all(
    [url + "?utm_source=ad#lead", url].map((href) =>
      c.later({ url: href }, "test"),
    ),
  );
  assert.equal(a.id, b.id);
  assert.equal(a.saved, true);
  assert.equal(a.reading?.brief, undefined);
  assert.deepEqual(a.paragraphs, ["ひとつめ。", "二つめ。"]);
  assert.equal(db.all("articles").length, 1);
  assert.equal(db.rows("SELECT * FROM polls").length, 0);
  assert.deepEqual(
    db.rows("SELECT kind FROM events").map((row) => row.kind),
    ["saved"],
  );
  assert.equal(await prepareNext(db), false);
  for (const bad of [
    "file:///tmp/foo",
    "https://user:pass@example.org/path",
    url + "?token=private",
  ])
    await assert.rejects(c.later({ url: bad }, "test"));
  db.put("sources", source);
  ingest(db, source, { title: "feed", items: [item("from-rss")] });
  const saved = await c.later({ url: url + "/from-rss" }, "test");
  assert.equal(saved.sourceId, source.id);
  assert.equal(db.all("articles").length, 2);
});
test("manual save and reload can read a public page even if robots.txt returns 403", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let text = "港に着いた。";
  const load = createSiteFetcher(async (href) => {
    assert.equal(db.db.isTransaction, false);
    return {
      url: href,
      status: href.endsWith("/robots.txt") ? 403 : 200,
      headers: {},
      bytes: Buffer.from(`<article><p>${text}</p></article>`),
    };
  });
  const c = new Collector(db, load);
  await assert.rejects(load(url), /robots/);
  const a = await c.later({ url }, "phone");
  assert.deepEqual(a.paragraphs, [text]);
  text = "船が出た。";
  const refreshed = await c.refreshArticle({
    id: a.id,
    revision: 1,
    action: "extract",
  });
  assert.deepEqual(refreshed.paragraphs, [text]);
  await assert.rejects(load(url), /robots/);
});

test("an inaccessible page is saved once as a link with its memo and can recover without losing either", async (t) => {
  const db = translationStore();
  t.after(() => db.db.close());
  configure(db, { later: { minimum: 0, provider: "mock" } });
  let status = 403;
  const c = new Collector(
    db,
    createSiteFetcher(async (href) => ({
      url: href,
      status: href.endsWith("/robots.txt") ? 403 : status,
      headers: {},
      bytes: Buffer.from(
        status === 403
          ? "<html>Access denied</html>"
          : "<article><h1>海の便り</h1><p>船が出た。</p></article>",
      ),
    })),
  );
  c.readerApi = async () =>
    assert.fail("restricted pages must not be forwarded");
  const input = { url: url + "?ref=one", shared: true, saveNote: "週末に読む" };
  const a = await c.later(input, "phone");
  assert.equal(a.saved, true);
  assert.equal(a.url, input.url);
  assert.ok(!a.title.includes("ref=one"));
  assert.equal(a.memos?.[0].text, input.saveNote);
  assert.deepEqual(a.paragraphs, []);
  assert.equal(a.reading?.brief, undefined);
  assert.equal(db.one("SELECT 1 FROM saved_translations"), undefined);
  assert.equal(await c.expandNext(), false);
  assert.equal((await c.later(input, "phone")).id, a.id);
  assert.equal(db.all("articles").length, 1);
  const retry = { id: a.id, revision: 1, action: "extract" };
  await assert.rejects(c.refreshArticle(retry), /アクセス制限/);
  status = 200;
  const updated = await c.refreshArticle(retry);
  assert.equal(updated.title, "海の便り");
  assert.equal(db.find("海の便り")[0]?.id, a.id);
  assert.equal(
    db.one("SELECT title FROM headlines WHERE id=?", a.id)?.title,
    updated.title,
  );
  assert.deepEqual(updated.paragraphs, ["船が出た。"]);
  assert.deepEqual(updated.memos, a.memos);
  assert.equal(updated.saved, true);
  assert.equal(updated.revision, 2);
  status = 403;
  await assert.rejects(
    c.refreshArticle({ ...retry, revision: 2 }),
    /アクセス制限/,
  );
  assert.deepEqual(db.article(a.id).paragraphs, updated.paragraphs);
});

test("a disallowed redirect saves only the requested link, without fetching the destination", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const requested: string[] = [];
  const c = new Collector(
    db,
    createSiteFetcher(async (href) => {
      requested.push(href);
      const robots = href.endsWith("/robots.txt");
      return {
        url: href,
        status: robots ? 200 : 302,
        headers: { location: "/private/1" },
        bytes: Buffer.from("User-agent: *\nDisallow: /private/"),
      };
    }),
  );
  const saved = await c.later({ url }, "phone");
  assert.deepEqual(requested, ["https://example.org/robots.txt", url]);
  assert.equal(saved.url, url);
  assert.deepEqual(saved.paragraphs, []);
});

test("missing text permits bookmarking but invalid destinations still fail the save", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const c = new Collector(
    db,
    createSiteFetcher(async (href) => {
      const login = href.endsWith("/login");
      const redirect = href.endsWith("/redirect");
      const rules = href.endsWith("/robots.txt");
      return {
        url: href,
        status: rules
          ? href.includes("busy.example.org")
            ? 503
            : 404
          : redirect
            ? 302
            : 200,
        headers: { location: "file:///not-public" },
        bytes: Buffer.from(
          login ? '<html><input type="password"></html>' : "<html></html>",
        ),
      };
    }),
  );
  c.readerApi = async () => {
    throw Error("offline");
  };
  for (const href of [url, url + "/login", "https://busy.example.org/story"]) {
    const saved = await c.later({ url: href }, "phone");
    assert.equal(saved.saved, true);
    assert.deepEqual(saved.paragraphs, []);
  }
  await assert.rejects(
    c.later({ url: url + "/redirect" }, "phone"),
    /公開 HTTP/,
  );
  await assert.rejects(
    new Collector(db).later({ url: "https://127.0.0.1/local" }, "phone"),
    /非公開/,
  );
  assert.equal(db.all("articles").length, 3);
});

test("one generation per save, citations and permissions checked around model calls", async () => {
  const db = new Store();
  configure(db, { later: { minimum: 0, provider: "mock" } });
  const a = await page(db).later({ url }, "test");
  assert.equal(a.reading?.brief?.status, "queued");
  let calls = 0;
  const call = async () => {
    assert.equal(db.db.isTransaction, false);
    calls++;
    return JSON.stringify({
      summary: "要点",
      topics: ["旅"],
      questions: ["根拠は？"],
    });
  };
  await Promise.all([prepareNext(db, call), prepareNext(db, call)]);
  assert.equal(calls, 1);
  assert.equal(db.article(a.id).reading?.brief?.summary, "要点");
  const restart = () => {
    change(db, a, false);
    change(db, a, true);
  };
  restart();
  await prepareNext(db, async () => {
    change(db, a, false);
    return call();
  });
  assert.equal(db.article(a.id).reading, undefined);
  restart();
  const s = db.get("sources", a.sourceId)!;
  await prepareNext(db, async () => {
    db.put("sources", { ...s, blocked: true });
    return call();
  });
  assert.equal(db.article(a.id).reading?.brief?.status, "failed");
  restart();
  await prepareNext(db, call);
  assert.equal(calls, 3);
  db.put("sources", s);
  restart();
  await prepareNext(db, async () => {
    recoverBriefs(db);
    return call();
  });
  assert.equal(db.article(a.id).reading?.brief?.status, "failed");
  restart();
  configure(db, { later: { minimum: 0, provider: "" } });
  await prepareNext(db, call);
  assert.equal(calls, 4);
});
test("automatic saves use explicit history once per batch and never train themselves", async () => {
  const db = new Store();
  db.put("sources", source);
  const feed = (prefix: string, n: number) => ({
    title: "旅",
    items: Array.from({ length: n }, (_, i) =>
      item(prefix + i, "鉄道 山陰 " + prefix + i),
    ),
  });
  ingest(db, source, feed("first", 2));
  const seed = db.all("articles");
  for (const a of seed)
    apply(db, "test", [
      {
        target: a.id,
        id: randomUUID(),
        field: "feedback",
        base: a.version,
        value: "more",
      },
    ]);
  configure(db, { later: { minimum: 80, provider: "mock" } });
  assert.equal(
    db.all("articles").some((a) => a.saved),
    false,
  );
  const many = feed("other", 500);
  for (const entry of many.items) entry.partial = true;
  ingest(db, source, many);
  const automatic = db.all("articles").filter((a) => a.saved);
  assert.equal(automatic.length, 3);
  assert.ok(automatic.every((a) => a.reading?.score! >= 80));
  assert.equal(db.rows("SELECT * FROM signals").length, 2);
  assert.equal(await prepareNext(db), false);
  assert.equal(await page(db).expandNext(), true);
  assert.equal(await prepareNext(db), true);
  change(db, automatic[0], false);
  ingest(db, source, many);
  assert.equal(db.all("articles").filter((a) => a.saved).length, 2);
  ingest(db, { ...source, muted: true }, feed("muted", 4));
  assert.equal(db.all("articles").filter((a) => a.saved).length, 2);
  const candidates = db.all("articles");
  const start = performance.now();
  const scores = rankLater(db, candidates);
  console.log(
    "local ranking",
    scores.length,
    "articles",
    (performance.now() - start).toFixed(1),
    "ms",
  );
  assert.equal(scores.length, candidates.length);
});

test("bridge checks unsave and provider revocation before handing over excerpts", async () => {
  const db = new Store();
  const allow = () =>
    configure(db, { later: { minimum: 0, provider: "ollama" } });
  process.env.YOMU_BRIDGE_PROVIDERS = "ollama";
  try {
    allow();
    const a = await page(db).later({ url }, "test");
    const waiting = prepareNext(db);
    change(db, a, false);
    assert.deepEqual(bridgeJob(db, "ollama"), {});
    await waiting;
    change(db, a, true);
    const revoked = prepareNext(db);
    configure(db, { later: { minimum: 0, provider: "" } });
    assert.deepEqual(bridgeJob(db, "ollama"), {});
    await revoked;
    assert.equal(db.article(a.id).reading?.brief?.status, "failed");
    allow();
    change(db, a, false);
    change(db, a, true);
    const ready = prepareNext(db);
    const allowed = bridgeJob(db, "ollama");
    assert.ok(allowed.id);
    completeJob(
      db,
      "ollama",
      allowed.id,
      JSON.stringify({
        summary: "要点",
        topics: ["旅"],
        questions: ["どこへ？"],
      }),
    );
    await ready;
    assert.equal(db.article(a.id).reading?.brief?.status, "ready");
  } finally {
    delete process.env.YOMU_BRIDGE_PROVIDERS;
  }
});

test("a new feed revision never displays or requeues the previous brief", async () => {
  const db = new Store();
  db.put("sources", source);
  const feed = (title: string) => ({
    title: "旅",
    items: [item("news", title)],
  });
  configure(db, { later: { minimum: 0, provider: "mock" } });
  ingest(db, source, feed("初版"));
  const [a] = db.all("articles");
  change(db, a, true);
  await prepareNext(db, async () => {
    ingest(db, source, feed("次の版"));
    return JSON.stringify({
      summary: "古い要点",
      topics: ["旅"],
      questions: ["時刻は？"],
    });
  });
  const current = db.article(a.id);
  assert.equal(current.revision, 2);
  assert.equal(current.saved, true);
  assert.equal(current.reading?.brief, undefined);
  assert.equal(await prepareNext(db), false);
});

function translationStore() {
  const db = new Store();
  db.put("sources", source);
  configure(db, {
    ai: {
      revision: 0,
      profiles: [
        { id: "t", name: "Default", provider: "mock", model: "mock-fast" },
      ],
      assignments: { default: "t" },
    },
  });
  return db;
}

test("saved translation defers to the full article and never sends Japanese, code or cancelled saves", async () => {
  const db = translationStore();
  ingest(db, source, {
    title: "feed",
    items: [
      { ...item("excerpt"), partial: true, paragraphs: ["More…"] },
      {
        ...item("ja"),
        paragraphs: [
          "TypeScript の型定義を整理する方法について説明します。",
          "const tomorrow = start();",
        ],
        codeBlocks: { 1: "ts" },
      },
      {
        ...item("code"),
        paragraphs: ["console.log(42)"],
        codeBlocks: { 0: "js" },
      },
      { ...item("cancel"), paragraphs: ["The next ferry leaves soon."] },
      { ...item("zh"), paragraphs: ["下一班渡船即将出发。"] },
    ],
  });
  for (const article of db.all("articles")) {
    change(db, article, true);
    if (article.url.endsWith("cancel")) change(db, article, false);
  }
  for (let i = 0; i < 6; i++) scheduleSavedTranslation(db);
  const chinese = db.all("articles").find((a) => a.url.endsWith("zh"))!;
  assert.deepEqual(
    db.rows("SELECT article FROM translation_jobs").map((j) => j.article),
    [chinese.id],
  );
  change(db, chinese, false);
  assert.equal(db.one("SELECT 1 FROM translation_jobs"), undefined);
  assert.ok(await page(db).expandNext());
  assert.ok(db.all("articles").some((a) => a.content === "full"));
  scheduleSavedTranslation(db);
  assert.equal(db.one("SELECT 1 FROM translation_jobs"), undefined);
  assert.equal(db.one("SELECT 1 FROM saved_translations"), undefined);
  db.db.close();
});

test("saved RSS resolves the current revision and shares work with a reader or RSS", async () => {
  const db = translationStore();
  ingest(db, source, {
    title: "feed",
    items: [{ ...item("short"), partial: true, paragraphs: ["Intro"] }],
  });
  const a = db.all("articles")[0];
  change(db, a, true);
  scheduleSavedTranslation(db);
  assert.equal(db.one("SELECT 1 FROM translation_jobs"), undefined);
  const c = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<article><h2>Ports</h2><p>From coast to coast by ferry</p></article>",
    ),
  }));
  await c.expandNext();
  const full = db.article(a.id);
  assert.deepEqual(full.headings, { 0: 2 });
  assert.equal(full.revision, 2);
  scheduleSavedTranslation(db);
  const job = translationJob(db, {
    action: "start",
    articleId: a.id,
    revision: 2,
    provider: "mock",
    model: "mock-fast",
  });
  change(db, full, false);
  assert.equal(db.one("SELECT id FROM translation_jobs")?.id, job.id);
  assert.equal(db.one("SELECT count(*) n FROM translation_jobs")?.n, 1);
  configure(db, { rss: { feeds: [source.id], folders: [], provider: "mock" } });
  ingest(db, source, {
    title: "feed",
    items: [{ ...item("rss"), paragraphs: ["Next sailing"] }],
  });
  const rss = db.all("articles").find((a) => a.url.endsWith("/rss"))!;
  change(db, rss, true);
  scheduleSavedTranslation(db);
  assert.equal(db.one("SELECT count(*) n FROM translation_jobs")?.n, 1);
  await prepareNext(db);
  scheduleSavedTranslation(db);
  assert.equal(db.article(rss.id).rss?.status, "ready");
  assert.equal(db.one("SELECT count(*) n FROM translation_jobs")?.n, 1);
  assert.equal(db.one("SELECT 1 FROM saved_translations"), undefined);
  db.db.close();
});

test("bursts leave room for a reader and never switch a queued save to another model", () => {
  const db = translationStore();
  ingest(db, source, {
    title: "news",
    items: Array.from({ length: 9 }, (_, i) => ({
      ...item(String(i)),
      paragraphs: ["The ferry arrives at noon."],
    })),
  });
  const articles = db.all("articles");
  for (const a of articles) change(db, a, true);
  for (const _ of articles) scheduleSavedTranslation(db);
  assert.equal(db.one("SELECT count(*) n FROM translation_jobs")!.n, 4);
  assert.equal(
    db.one("SELECT count(*) n FROM saved_translations WHERE job IS NULL")!.n,
    5,
  );
  const last = articles.at(-1)!;
  const manual = translationJob(db, {
    action: "start",
    articleId: last.id,
    revision: last.revision,
    provider: "mock",
    model: "mock-fast",
  });
  assert.equal(manual.status, "queued");
  for (const a of articles.slice(0, 4)) change(db, a, false);
  configure(db, {
    ai: {
      revision: 1,
      profiles: [
        { id: "other", name: "New", provider: "mock", model: "mock-long" },
      ],
      assignments: { translation: "other" },
    },
  });
  for (const _ of articles) scheduleSavedTranslation(db);
  assert.equal(db.one("SELECT 1 FROM saved_translations"), undefined);
  assert.equal(db.one("SELECT count(*) n FROM translation_jobs")!.n, 1);
  assert.equal(db.one("SELECT id FROM translation_jobs")!.id, manual.id);
  db.db.close();
});

test("a shorter new extraction keeps identity, anchors and old citations and survives a feed poll", async () => {
  const db = translationStore();
  configure(db, { later: { provider: "mock", minimum: 0 } });
  const feed = {
    title: "Feed",
    items: [
      {
        ...item("article"),
        paragraphs: [
          "Share this post",
          "Walk down the pier.",
          "Related posts",
          "Unrelated",
        ],
      },
    ],
  };
  ingest(db, source, feed);
  const [a] = db.all("articles");
  change(db, a, true);
  const saved = db.article(a.id);
  saved.position = { revision: 1, paragraph: 1, offset: 3 };
  saved.highlights = [
    {
      id: randomUUID(),
      revision: 1,
      paragraph: 1,
      start: 0,
      quote: "Walk",
      note: "remember",
      tags: [],
    },
  ];
  db.put("articles", saved);
  await prepareNext(db);
  let html =
    "<article><h1>Title</h1><p>Walk down the pier.</p><h2>Wind</h2><button>Like</button></article>";
  const c = new Collector(db, async (href) => {
    assert.equal(db.db.isTransaction, false);
    assert.equal(href, feed.items[0].url);
    return { url: href, status: 200, headers: {}, bytes: Buffer.from(html) };
  });
  const input = { id: a.id, revision: 1, action: "extract" };
  const result = await c.refreshArticle(input);
  assert.equal(result.saved, true);
  assert.equal(result.reading?.at, saved.reading?.at);
  assert.deepEqual(result.highlights, saved.highlights);
  assert.deepEqual(result.paragraphs, ["Walk down the pier.", "Wind"]);
  assert.deepEqual(result.position, { revision: 2, paragraph: 0, offset: 3 });
  assert.deepEqual(result.headings, { 1: 2 });
  assert.equal(result.reading?.brief, undefined);
  assert.equal(db.article(a.id, 1).paragraphs[1], "Walk down the pier.");
  assert.equal(db.one("SELECT 1 FROM saved_translations"), undefined);
  await assert.rejects(c.refreshArticle(input), /最新版/);
  const latest = { ...input, revision: 2 };
  assert.equal((await c.refreshArticle(latest)).revision, 2);
  html = "<main><button>Login</button></main>";
  await assert.rejects(c.refreshArticle(latest), /本文/);
  ingest(db, source, feed);
  assert.equal(db.article(a.id).revision, 2);
  assert.equal(
    db.one("SELECT count(*) n FROM events WHERE kind='saved'")?.n,
    1,
  );
  assert.equal(db.find("Unrelated").length, 0);
  assert.equal(db.find("Wind").length, 1);
});

test("saved article regeneration retries a failed brief and replaces a finished translation only on request", async () => {
  const db = translationStore();
  configure(db, { later: { minimum: 0, provider: "mock" } });
  const c = new Collector(db, async (href) => ({
    url: href,
    headers: {},
    status: 200,
    bytes: Buffer.from("<article><p>Welcome aboard.</p></article>"),
  }));
  const saved = await c.later({ url }, "test");
  const ref = { id: saved.id, revision: saved.revision };
  await prepareNext(db, async () => "{}");
  assert.equal(db.article(saved.id).reading?.brief?.status, "failed");
  scheduleSavedTranslation(db);
  const { claimTranslation, finishTranslation } =
    await import("../services/ai/translation-jobs.ts");
  const { invoke } = await import("../services/ai/chat.ts");
  const mock: typeof invoke = (store, provider, prompt, refs, purpose) => {
    assert.equal(provider, "mock");
    return invoke(store, provider, prompt, refs, purpose);
  };
  const job = claimTranslation(db, "run")!;
  await finishTranslation(db, job.id, "run", mock, 0);
  const retry = await c.refreshArticle({ ...ref, action: "summary" });
  assert.equal(retry.reading?.brief?.status, "queued");
  await assert.rejects(
    c.refreshArticle({ ...ref, action: "generate" }),
    /生成中/,
  );
  await prepareNext(db);
  assert.equal(db.article(saved.id).reading?.brief?.status, "ready");
  assert.equal(
    translationJob(db, { id: job.id, action: "poll" }).status,
    "ready",
  );
  const refreshed = await c.refreshArticle({ ...ref, action: "generate" });
  assert.equal(refreshed.reading?.brief?.status, "queued");
  assert.equal(refreshed.revision, saved.revision);
  assert.equal(refreshed.reading?.at, saved.reading?.at);
  const second = claimTranslation(db, "next")!;
  assert.ok(second);
  assert.notEqual(second.id, job.id);
  await finishTranslation(db, second.id, "next", mock, 0);
  assert.deepEqual(
    translationJob(db, { action: "poll", id: second.id }).paragraphs,
    ["確認訳　Welcome aboard."],
  );
  assert.equal(db.all("articles").length, 1);
});

test("re-extraction rechecks access after fetch and AI regeneration respects RSS scopes", async () => {
  const db = translationStore();
  configure(db, { rss: { feeds: [source.id], folders: [], provider: "mock" } });
  ingest(db, source, { title: "feed", items: [item("hello")] });
  const [a] = db.all("articles");
  const c = new Collector(db, async (href) => {
    db.put("sources", { ...source, blocked: true });
    return {
      url: href,
      status: 200,
      headers: {},
      bytes: Buffer.from("<article><p>Update.</p></article>"),
    };
  });
  const input = { id: a.id, revision: 1, action: "generate" };
  await prepareNext(db);
  assert.equal(db.article(a.id).rss?.status, "ready");
  assert.equal((await c.refreshArticle(input)).rss?.status, "queued");
  await prepareNext(db);
  await assert.rejects(
    c.refreshArticle({ ...input, action: "extract" }),
    /配信元/,
  );
  await assert.rejects(c.refreshArticle(input), /配信元/);
  assert.equal(db.article(a.id).revision, 1);
  db.put("sources", source);
  configure(db, { rss: { feeds: [], folders: [], provider: "" } });
  await assert.rejects(c.refreshArticle(input), /AI の設定/);
});

test("manual summaries keep prepared translations readable through retries, with no translation call", async () => {
  const db = translationStore();
  configure(db, { rss: { feeds: [source.id], folders: [], provider: "mock" } });
  ingest(db, source, {
    title: "feed",
    items: [
      { ...item("summary"), paragraphs: ["The next ferry leaves soon."] },
    ],
  });
  const c = new Collector(db);
  const [a] = db.all("articles");
  const input = { id: a.id, revision: a.revision, action: "summary" };
  await prepareNext(db);
  const cached = db.article(a.id).rss!.translation;
  assert.ok(cached?.length);
  configure(db, { rss: { feeds: [], folders: [], provider: "" } });
  const result = await c.refreshArticle(input);
  assert.deepEqual(result.rss?.translation, cached);
  await assert.rejects(c.refreshArticle(input), /生成中/);
  await prepareNext(db, async () => "{}");
  assert.equal(db.article(a.id).rss?.status, "failed");
  assert.deepEqual(db.article(a.id).rss?.translation, cached);
  await c.refreshArticle(input);
  const calls: string[] = [];
  await prepareNext(db, async (_db, _provider, _prompt, _refs, purpose) => {
    calls.push(purpose);
    return JSON.stringify({
      summary: "新しい要約",
      topics: [],
      questions: ["次の便は？"],
    });
  });
  assert.deepEqual(calls, ["BRIEF"]);
  const updated = db.article(a.id);
  assert.equal(updated.rss?.summary, "新しい要約");
  assert.deepEqual(updated.rss?.translation, cached);
  assert.equal(updated.revision, a.revision);
  assert.equal(updated.saved, false);
  assert.equal(db.one("SELECT 1 FROM translation_jobs"), undefined);
});

test("explicit summary works without automatic preparation or a saved flag", async () => {
  const db = translationStore();
  ingest(db, source, { title: "feed", items: [item("plain")] });
  const [a] = db.all("articles");
  const c = new Collector(db);
  await c.refreshArticle({ id: a.id, revision: 1, action: "summary" });
  await prepareNext(db);
  assert.ok(db.article(a.id).rss?.summary);
  assert.equal(db.article(a.id).rss?.translation, undefined);
  assert.equal(db.article(a.id).reading, undefined);
});
