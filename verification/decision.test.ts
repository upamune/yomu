import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Store } from "../services/host/store.ts";
import { api } from "../services/host/api.ts";
import { issue } from "../services/host/auth.ts";
import { apply, configure, ingest } from "../services/host/library.ts";
import { selectNext } from "../services/ai/select.ts";
import { systemOne } from "../services/ai/decision.ts";
import { bridgeJob, completeJob } from "../services/ai/chat.ts";
import { prepareNext } from "../services/ai/brief.ts";

const provider = "ollama-cloud";
const model = "clef-2:cloud";
const source = {
  id: "feed",
  title: "Example",
  url: "https://example.org/feed",
  blocked: false,
  muted: false,
  folder: "",
  status: "正常",
  render: false,
};
const ai = {
  revision: 0,
  profiles: [{ id: "p", provider, model, name: "選別" }],
  assignments: { selection: "p" },
};
const later = { minimum: 80, provider: "mock" };
const news = (n: number) => ({
  title: "News",
  items: Array.from({ length: n }, (_, i) => ({
    guid: "item" + i,
    title: "story" + i,
    paragraphs: ["本文".repeat(300)],
    partial: false,
    tags: [],
    url: "https://example.org/" + i,
    published: 100 + i,
  })),
});
function fixture(t: TestContext) {
  const old = { ...process.env };
  const db = new Store();
  t.after(() => {
    db.db.close();
    process.env = old;
  });
  delete process.env.YOMU_OLLAMA_CLI;
  process.env.YOMU_BRIDGE_PROVIDERS = provider;
  process.env.YOMU_MOCK = "1";
  db.put("sources", source);
  configure(db, { ai, later, enabled: true });
  return db;
}
function answer(scores: number[], ad = -1, repeat = -1) {
  const answers: Record<string, unknown> = {};
  scores.forEach((save, i) => {
    for (const [key, noul] of Object.entries({
      save,
      ad: i === ad ? 1 : 0,
      repeat: i === repeat ? 1 : 0,
      depth: 0.7,
      relevant: 0.8,
    }))
      answers["a" + i + "_" + key] = { type: "noul", noul };
  });
  return JSON.stringify({ answers });
}
test("one bounded System One call, three highest eligible scores, never learns from itself", async (t) => {
  const db = fixture(t);
  process.env.YOMU_OLLAMA_CLI = "/test/ollama";
  const sent: RequestInit[] = [];
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, request: RequestInit) => {
      assert.equal(db.db.isTransaction, false);
      assert.equal(url, "http://127.0.0.1:11434/v1/systemone");
      assert.equal(request.redirect, "error");
      sent.push(request);
      return new Response(
        answer(
          [0.99, 0.98, 0.95, 0.8, 0.79, 0.7, 0.5, 0.1, 0.1, 0.1, 0.1, 0.1],
          0,
        ),
      );
    },
  );
  assert.equal(ingest(db, source, news(200)), 200);
  assert.equal(mock.mock.calls.length, 0);
  assert.ok(!db.all("articles").some((a) => a.saved));
  await selectNext(db);
  assert.equal(sent.length, 1);
  const body = JSON.parse(String(sent[0].body));
  assert.equal(body.model, model);
  assert.equal(Object.keys(body.questions).length, 60);
  assert.equal(Object.keys(body.state).length, 12);
  assert.equal(body.state.a0.excerpt.length, 480);
  assert.deepEqual(Object.keys(body.state.a0).sort(), [
    "excerpt",
    "interest",
    "readSimilar",
    "title",
  ]);
  assert.ok(!JSON.stringify(body).includes("example.org"));
  assert.deepEqual(
    db
      .all("articles")
      .filter((a) => a.saved)
      .map((a) => a.reading?.score)
      .sort(),
    [80, 95, 98],
  );
  assert.equal(db.rows("SELECT * FROM signals").length, 0);
  assert.equal(db.rows("SELECT * FROM events WHERE kind='saved'").length, 3);
  assert.equal(await prepareNext(db), true);
  assert.equal(await selectNext(db), false);
  assert.equal(ingest(db, source, news(200)), 0);
  assert.equal(await selectNext(db), false);
});
test("profiles do not enable automatic saves and cannot swap text and decision models", async (t) => {
  const db = fixture(t);
  const next = { ...ai, revision: 1 };
  assert.throws(() =>
    configure(db, { ai: { ...next, assignments: { translation: "p" } } }),
  );
  assert.throws(() =>
    configure(db, {
      ai: { ...next, profiles: [{ ...ai.profiles[0], model: "text:cloud" }] },
    }),
  );
  assert.throws(() =>
    configure(db, {
      ai: { ...next, profiles: [{ ...ai.profiles[0], provider: "mock" }] },
    }),
  );
  configure(db, { later: { ...later, minimum: 0 } });
  ingest(db, source, news(4));
  configure(db, { later, enabled: false });
  ingest(db, source, news(6));
  configure(db, { enabled: true });
  ingest(db, { ...source, url: "https://example.org/…" }, news(8));
  ingest(db, { ...source, blocked: true }, news(10));
  ingest(db, { ...source, muted: true }, news(12));
  assert.equal(await selectNext(db), false);
  assert.ok(db.all("articles").every((a) => !a.saved));
});
test("bridge checks revocation before handoff, and user actions win during inference", async (t) => {
  const db = fixture(t);
  ingest(db, source, news(2));
  const waiting = selectNext(db);
  configure(db, { later: { ...later, minimum: 0 } });
  assert.deepEqual(bridgeJob(db, provider), {});
  await waiting;
  configure(db, { later });
  ingest(db, source, news(4));
  const second = selectNext(db);
  const job = bridgeJob(db, provider);
  assert.equal(job.model, model);
  assert.equal(job.purpose, "DECISION");
  assert.equal(bridgeJob(db, provider).id, undefined);
  const first = JSON.parse(job.prompt.user)[0];
  const article = db.all("articles").find((a) => a.title === first.title)!;
  apply(db, "device", [
    {
      id: randomUUID(),
      field: "read",
      base: article.version,
      target: article.id,
      value: true,
    },
  ]);
  completeJob(db, provider, job.id!, answer([0.99, 0.95]));
  await second;
  assert.equal(db.article(article.id).saved, false);
  assert.equal(db.all("articles").filter((a) => a.saved).length, 1);
  assert.equal(db.rows("SELECT * FROM ai_jobs").length, 0);
});
test("bad or stale decisions are discarded without retry or fallback", async (t) => {
  const db = fixture(t);
  let i = 0;
  for (const bad of [
    "{}",
    "error",
    answer([1.1]),
    answer([0.799]),
    answer([0.99]),
  ]) {
    ingest(db, source, news(++i));
    await selectNext(db, async () => {
      if (i === 5)
        configure(db, { ai: { ...ai, revision: 1, assignments: {} } });
      return bad;
    });
    assert.equal(await selectNext(db), false);
  }
  assert.ok(db.all("articles").every((a) => !a.saved));
});
test("cleared permissions cancel pending batches, no previously read title leaves the host", async (t) => {
  const db = fixture(t);
  ingest(db, source, news(1));
  const prior = db.all("articles")[0];
  prior.read = true;
  db.put("articles", prior);
  apply(db, "device", [
    {
      id: randomUUID(),
      field: "blocked",
      base: 0,
      target: source.id,
      value: true,
    },
  ]);
  apply(db, "device", [
    {
      id: randomUUID(),
      field: "blocked",
      base: 0,
      target: source.id,
      value: false,
    },
  ]);
  assert.equal(await selectNext(db), false);
  ingest(db, source, news(2));
  const a = db.all("articles").find((row) => row.id !== prior.id)!;
  a.storyId = prior.storyId;
  db.put("articles", a);
  let data = "";
  await selectNext(db, async (_db, _provider, prompt) => {
    data = prompt.user;
    return answer([0.99], -1, 0);
  });
  assert.equal(JSON.parse(data)[0].readSimilar, true);
  assert.ok(!data.includes(prior.title));
  assert.ok(!db.article(a.id).saved);
});
test("Ollama bridge posts decisions to the signed-in daemon, never to the text CLI", async (t) => {
  const db = fixture(t);
  ingest(db, source, news(1));
  const identity = issue(db, "test", "bridge", [provider]);
  const server = api(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const stub = `const local=globalThis.fetch;globalThis.fetch=async(url,req)=>{
 if(String(url).startsWith(${JSON.stringify(origin + "/")}))return local(url,req);
 if(String(url)!=="http://127.0.0.1:11434/v1/systemone"||JSON.parse(req.body).model!=="clef-2:cloud")throw Error();
 return new Response(${JSON.stringify(answer([0.92]))});
 }`;
  const waiting = selectNext(db);
  const child = spawn(
    process.execPath,
    [
      "--import",
      "data:text/javascript," + encodeURIComponent(stub),
      "services/ai/bridge.ts",
      provider,
    ],
    {
      env: {
        YOMU_ORIGIN: origin,
        YOMU_BRIDGE_TOKEN: identity.token,
        YOMU_OLLAMA_CLI: "/never/used",
      },
      stdio: "ignore",
    },
  );
  t.after(() => {
    child.kill();
  });
  await waiting;
  assert.equal(db.all("articles")[0].reading?.score, 92);
});
test("direct API respects the budget and strips the daemon-only suffix", async (t) => {
  const db = fixture(t);
  delete process.env.YOMU_BRIDGE_PROVIDERS;
  process.env.OLLAMA_API_KEY = "fake";
  process.env.OLLAMA_MODEL = "text:cloud";
  process.env.AI_MONTHLY_YEN = "1";
  process.env.AI_JOB_MAX_YEN = "1";
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, req: RequestInit) => {
      assert.equal(url, "https://ollama.com/v1/systemone");
      assert.equal(JSON.parse(String(req.body)).model, "clef-2");
      return new Response(answer([0.95]));
    },
  );
  await assert.rejects(systemOne("local", "[]"));
  ingest(db, source, news(1));
  await selectNext(db);
  ingest(db, source, news(2));
  await selectNext(db);
  assert.equal(mock.mock.calls.length, 1);
  assert.equal(db.all("articles").filter((a) => a.saved).length, 1);
});

test("RSS expansion preserves pending decisions but a feed edit invalidates them", async (t) => {
  const db = fixture(t);
  configure(db, { rss: { provider: "mock", feeds: [source.id], folders: [] } });
  const feed = news(1);
  feed.items[0].partial = true;
  ingest(db, source, feed);
  const waiting = selectNext(db);
  const { Collector } = await import("../services/host/collector.ts");
  const collector = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<article><p>" + "港の時刻表".repeat(280) + "</p></article>",
    ),
  }));
  assert.equal(await collector.expandNext(), true);
  const job = bridgeJob(db, provider);
  assert.equal(job.purpose, "DECISION");
  completeJob(db, provider, job.id!, answer([0.88]));
  await waiting;
  const [a] = db.all("articles");
  assert.equal(a.content, "full");
  assert.equal(a.reading?.score, 88);
  assert.equal(a.reading?.brief, undefined);
  assert.equal(a.rss?.status, "queued");
  const more = news(2);
  more.items.shift();
  ingest(db, source, more);
  more.items[0].paragraphs = ["新しい内容"];
  ingest(db, source, more);
  assert.equal(await selectNext(db), false);
});
