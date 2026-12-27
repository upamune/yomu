import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { apply, configure, ingest } from "../services/host/library.ts";
import { prepareNext, recoverBriefs } from "../services/ai/brief.ts";
import { bridgeJob, completeJob } from "../services/ai/chat.ts";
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
