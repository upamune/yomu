import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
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
