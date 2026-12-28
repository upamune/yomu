import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { Store } from "../services/host/store.ts";
import { configure, ingest } from "../services/host/library.ts";
import { recoverBriefs } from "../services/ai/brief.ts";
import { Unclaimed } from "../services/ai/attempt.ts";
import { invoke } from "../services/ai/chat.ts";
import { aiWorkflows, reserveRun } from "../services/ai/workflows.ts";
import { tempo } from "../services/ai/runtime.ts";

process.env.YOMU_MOCK = "1";
const source = {
  id: "s",
  title: "fixture",
  url: "https://example.org/rss",
  folder: "news",
  status: "正常",
  render: false,
  blocked: false,
  muted: false,
};
const rss = { provider: "mock", feeds: ["s"], folders: [] };
const sentinel = "fixture-private-article-408";
const feed = {
  title: "news",
  items: [
    {
      guid: "first",
      title: sentinel,
      url: "https://example.org/abc",
      paragraphs: Array.from({ length: 81 }, (_, i) => sentinel + i),
      partial: false,
      tags: [],
      published: 1,
    },
  ],
};

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yomu-tempo-"));
  const path = join(dir, "reader.sqlite");
  const db = new Store(path);
  const server = await tempo(path);
  const workers: ReturnType<typeof aiWorkflows>["worker"][] = [];
  t.after(async () => {
    for (const w of workers) await w.shutdown();
    server.stop();
    db.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.put("sources", source);
  function worker(call: typeof invoke) {
    const service = aiWorkflows(db, server.client, call, 2500);
    workers.push(service.worker);
    void service.worker.run();
    return service;
  }
  return { db, worker, dir };
}

test("the workflow server starts with fresh history and preserves the previous database", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yomu-tempo-"));
  const path = join(dir, "reader.sqlite");
  const previous = path + ".tempo";
  const old = new DatabaseSync(previous);
  old.exec("PRAGMA user_version = 13"); // chibitempo v0.1.1
  old.close();
  const original = readFileSync(previous);
  const server = await tempo(path);
  t.after(() => {
    server.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const { runs } = await server.client.stats();
  assert.ok(Object.values(runs).every((count) => count === 0));
  assert.deepEqual(readFileSync(previous), original);
});

test(
  "chibitempo resumes the next translation batch after replacing the worker; no article text in history",
  { timeout: 25000 },
  async (t) => {
    const { db, worker, dir } = await fixture(t);
    configure(db, { rss });
    ingest(db, source, feed);
    const calls: string[] = [];
    let paused = false;
    const call: typeof invoke = async (...args) => {
      assert.equal(db.db.isTransaction, false);
      calls.push(args[4] + args[3][0].paragraph);
      if (calls.length === 3) {
        paused = true;
        throw new Unclaimed();
      }
      return invoke(...args);
    };
    const first = worker(call);
    const pending = first.dispatch("prepare");
    for (let i = 0; i < 500 && !paused; i++) await sleep(20);
    assert.ok(paused);
    await first.worker.shutdown();
    const id = reserveRun(db, "prepare");
    assert.ok(id);
    assert.equal(
      db.one("SELECT count(*) n FROM ai_steps WHERE run=?", id)?.n,
      2,
    );
    recoverBriefs(db);
    assert.equal(db.all("articles")[0].rss?.status, "running");
    const resumed = worker(call);
    assert.deepEqual(
      await Promise.all([pending, resumed.dispatch("prepare")]),
      [true, true],
    );
    assert.deepEqual(calls, [
      "BRIEF0",
      "TRANSLATE0",
      "TRANSLATE80",
      "TRANSLATE80",
    ]);
    const a = db.all("articles")[0];
    assert.equal(a.rss?.status, "ready");
    assert.equal(a.rss?.translation?.length, 81);
    assert.equal(db.one("SELECT 1 FROM ai_steps"), undefined);
    assert.equal(db.one("SELECT 1 FROM ai_runs"), undefined);
    const files = readdirSync(dir).filter((f) => f.includes(".tempo"));
    assert.ok(files.length);
    for (const f of files)
      assert.equal(readFileSync(join(dir, f)).includes(sentinel), false);
  },
);

test(
  "an interrupted provider call is never charged a second time, even with empty workflow history",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    configure(db, { rss });
    ingest(db, source, feed);
    const id = reserveRun(db, "prepare");
    assert.ok(id);
    db.run("INSERT INTO ai_steps VALUES(?, 'brief', NULL)", id);
    recoverBriefs(db);
    let calls = 0;
    const service = worker(async () => {
      calls++;
      throw Error();
    });
    assert.equal(await service.dispatch("prepare"), true);
    assert.equal(calls, 0);
    assert.equal(db.all("articles")[0].rss?.status, "failed");
    assert.equal(await service.dispatch("prepare"), false);
  },
);

test(
  "a lost start and lost checkpoints replay saved replies locally; revocation wins",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    configure(db, { rss });
    ingest(db, source, feed);
    const id = reserveRun(db, "prepare");
    assert.equal(reserveRun(db, "prepare"), id);
    db.run(
      "INSERT INTO ai_steps VALUES(?, 'brief', ?)",
      id!,
      db.seal(
        JSON.stringify({ summary: "saved", topics: [], questions: ["what"] }),
      ),
    );
    const calls: string[] = [];
    const service = worker(async (...args) => {
      calls.push(args[4]);
      configure(db, { rss: { ...rss, provider: "" } });
      return invoke(...args);
    });
    await service.dispatch("prepare");
    assert.deepEqual(calls, ["TRANSLATE"]);
    assert.equal(db.all("articles")[0].rss, undefined);
    assert.equal(db.one("SELECT 1 FROM ai_runs"), undefined);
  },
);

test(
  "selection hands off once to a saved brief, without resubmitting a possibly charged error",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const old = process.env.YOMU_BRIDGE_PROVIDERS;
    process.env.YOMU_BRIDGE_PROVIDERS = "ollama-cloud";
    t.after(() => {
      if (old === undefined) delete process.env.YOMU_BRIDGE_PROVIDERS;
      else process.env.YOMU_BRIDGE_PROVIDERS = old;
    });
    configure(db, {
      enabled: true,
      later: { minimum: 80, provider: "mock" },
      ai: {
        revision: 0,
        profiles: [
          {
            id: "c",
            name: "Clef",
            model: "clef-2:cloud",
            provider: "ollama-cloud",
          },
        ],
        assignments: { selection: "c" },
      },
    });
    ingest(db, source, feed);
    const calls: string[] = [];
    const service = worker(async (...args) => {
      calls.push(args[4]);
      if (args[4] === "DECISION")
        return JSON.stringify({
          answers: Object.fromEntries(
            ["save", "relevant", "depth", "ad", "repeat"].map((k) => [
              "a0_" + k,
              { type: "noul", noul: ["ad", "repeat"].includes(k) ? 0 : 1 },
            ]),
          ),
        });
      throw Error("uncertain");
    });
    const id = reserveRun(db, "selection");
    assert.ok(id);
    assert.equal(reserveRun(db, "selection"), id);
    await service.dispatch("selection");
    assert.equal(db.all("articles")[0].saved, true);
    assert.equal(await service.dispatch("prepare"), true);
    assert.equal(db.all("articles")[0].reading?.brief?.status, "failed");
    assert.deepEqual(calls, ["DECISION", "BRIEF"]);
    assert.equal(db.one("SELECT 1 FROM ai_runs"), undefined);
  },
);

test("expired work releases its lane and a manual retry gets a new run", async (t) => {
  const { db } = await fixture(t);
  configure(db, { rss });
  ingest(db, source, feed);
  const id = reserveRun(db, "prepare");
  assert.ok(id);
  db.now = () => Date.now() + 3_600_001;
  assert.equal(reserveRun(db, "prepare"), undefined);
  assert.equal(db.all("articles")[0].rss?.status, "failed");
  assert.equal(db.one("SELECT 1 FROM ai_runs"), undefined);
  configure(db, { rss, prepareUnread: true });
  assert.notEqual(reserveRun(db, "prepare"), id);
});
