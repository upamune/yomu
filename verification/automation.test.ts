import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";
import { configure, ingest } from "../services/host/library.ts";
import { recoverBriefs } from "../services/ai/brief.ts";
import { PlamoRateLimit } from "../services/ai/plamo.ts";
import { Unclaimed } from "../services/ai/attempt.ts";
import { translate } from "../services/ai/translate.ts";
import { invoke } from "../services/ai/chat.ts";
import { aiWorkflows, reserveRun } from "../services/ai/workflows.ts";
import {
  translationJob,
  pruneTranslations,
} from "../services/ai/translation-jobs.ts";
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

function manual(db: Store) {
  ingest(db, source, {
    ...feed,
    items: [
      { ...feed.items[0], paragraphs: feed.items[0].paragraphs.slice(0, 65) },
    ],
  });
  const a = db.all("articles")[0];
  return {
    action: "start",
    articleId: a.id,
    revision: a.revision,
    provider: "mock",
  };
}

test(
  "reader can disconnect at 39/65, restart the worker and catch up without another start",
  { timeout: 30000 },
  async (t) => {
    const { db, worker, dir } = await fixture(t);
    const input = manual(db);
    const { id } = translationJob(db, input);
    assert.equal(translationJob(db, input).id, id);
    const calls: number[] = [];
    const call: typeof invoke = async (...args) => {
      assert.equal(db.db.isTransaction, false);
      calls.push(args[3][0].paragraph);
      return invoke(...args);
    };
    const first = worker(call);
    await first.dispatch("translation");
    await first.dispatch("translation");
    const poll = { action: "poll", id };
    const partial = translationJob(db, poll);
    assert.equal(partial.done, 39);
    assert.equal(partial.paragraphs.length, 39);
    await first.worker.shutdown();
    const next = worker(call);
    // No client requests at all while the screen is locked.
    while (await next.dispatch("translation")) {}
    const final = translationJob(db, { ...poll, after: 39 });
    assert.equal(final.status, "ready");
    assert.equal(final.done, 65);
    assert.equal(final.start, 39);
    assert.equal(final.paragraphs.length, 26);
    assert.deepEqual(calls, [0, 3, 15, 27, 39, 51, 63]);
    assert.deepEqual(translationJob(db, input).paragraphs, [
      ...partial.paragraphs,
      ...final.paragraphs,
    ]);
    assert.ok(
      db
        .rows("SELECT content FROM translation_parts")
        .every((p) => !p.content.includes(sentinel)),
    );
    for (const f of readdirSync(dir).filter((f) => f.includes(".tempo")))
      assert.ok(!readFileSync(join(dir, f)).includes(sentinel));
    db.run("UPDATE translation_jobs SET updated=0");
    pruneTranslations(db);
    assert.equal(db.one("SELECT 1 FROM translation_parts"), undefined);
    assert.throws(() => translationJob(db, poll));
  },
);

test(
  "a deliberate pause stops the next claim; uncertain responses require an explicit retry",
  { timeout: 18000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const input = manual(db);
    let calls = 0;
    const { id } = translationJob(db, input);
    const runner = worker(async (...args) => {
      if (++calls === 1) translationJob(db, { id, action: "pause" });
      if (calls === 2) throw Error("response lost");
      return invoke(...args);
    });
    await runner.dispatch("translation");
    assert.equal(translationJob(db, input).status, "paused");
    assert.equal(await runner.dispatch("translation"), false);
    translationJob(db, { id, action: "resume" });
    await runner.dispatch("translation");
    assert.equal(translationJob(db, input).status, "failed");
    assert.equal(await runner.dispatch("translation"), false);
    assert.equal(calls, 4);
    translationJob(db, { id, action: "retry" });
    await runner.dispatch("translation");
    assert.equal(translationJob(db, input).done, 39);
    assert.equal(calls, 5);
    db.put("sources", { ...source, blocked: true });
    await runner.dispatch("translation");
    assert.throws(() => translationJob(db, { action: "poll", id }));
    assert.equal(calls, 5);
  },
);

test(
  "a selected paragraph stays isolated and a changed model cannot claim an old request",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const input = manual(db);
    const old = translationJob(db, { ...input, paragraph: 5 });
    const runner = worker(invoke);
    await runner.dispatch("translation");
    const part = translationJob(db, { id: old.id, action: "poll" });
    assert.deepEqual([part.start, part.total, part.done], [5, 1, 1]);
    assert.ok(part.paragraphs[0].endsWith(sentinel + "5"));
    const queued = translationJob(db, input);
    configure(db, {
      ai: {
        revision: 0,
        profiles: [
          { id: "a", name: "a", provider: "mock", model: "mock-fast" },
        ],
        assignments: { default: "a" },
      },
    });
    await runner.dispatch("translation");
    assert.throws(() => translationJob(db, { id: queued.id, action: "poll" }));
    assert.equal(
      db.one("SELECT state FROM translation_jobs WHERE id=?", queued.id)?.state,
      "failed",
    );
    assert.notEqual(
      translationJob(db, { ...input, model: "mock-fast" }).id,
      queued.id,
    );
  },
);

test(
  "three batches finish out of order, streaming only the contiguous prefix",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const input = manual(db);
    const { id } = translationJob(db, input);
    const gates = new Map(
      [3, 15, 27].map((index) => [index, Promise.withResolvers<void>()]),
    );
    let active = 0,
      peak = 0;
    const runner = worker(async (...args) => {
      peak = Math.max(peak, ++active);
      await gates.get(args[3][0].paragraph)?.promise;
      active--;
      return invoke(...args);
    });
    const read = () => translationJob(db, { id, action: "poll" });
    async function until(check: () => boolean) {
      for (let i = 0; i < 150 && !check(); i++) await sleep(20);
      assert.ok(check());
    }
    await runner.dispatch("translation");
    assert.equal(read().done, 3);
    const wave = runner.dispatch("translation");
    await until(() => active === 3);
    gates.get(27)!.resolve();
    await until(
      () => !!db.one("SELECT 1 FROM translation_parts WHERE first=27"),
    );
    assert.equal(read().paragraphs.length, 3);
    gates.get(3)!.resolve();
    await until(() => read().done === 15);
    assert.equal(read().paragraphs.length, 15);
    gates.get(15)!.resolve();
    await wave;
    assert.equal(peak, 3);
    assert.equal(read().done, 39);
    assert.deepEqual(
      read().paragraphs,
      feed.items[0].paragraphs.slice(0, 39).map((p) => "確認訳　" + p),
    );
  },
);

test("upgrading the translation cache preserves encrypted paragraphs and pending work", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yomu-upgrade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "cache.sqlite");
  const old = new DatabaseSync(path);
  old.exec(
    readFileSync("db/migrations/001.sql", "utf8")
      .replace("  reasoning TEXT NOT NULL DEFAULT '',", "")
      .replace("target,reasoning)", "target)"),
  );
  old.exec(
    "INSERT INTO translation_jobs VALUES('a','article',1,'mock','fast',-1,'queued',3,12,10,42,NULL); INSERT INTO translation_parts VALUES('a',0,'encrypted');",
  );
  old.close();
  const db = new Store(path);
  try {
    assert.equal(
      db.one(
        "SELECT reasoning FROM translation_jobs WHERE done=3 AND state='queued'",
      )?.reasoning,
      "",
    );
    assert.equal(
      db.one("SELECT content FROM translation_parts")?.content,
      "encrypted",
    );
    assert.deepEqual(db.rows("PRAGMA foreign_key_check"), []);
    db.run("DELETE FROM translation_jobs");
    assert.equal(db.one("SELECT 1 FROM translation_parts"), undefined);
  } finally {
    db.db.close();
  }
});

test(
  "a rate limit survives worker restart and never resubmits completed siblings",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const { id } = translationJob(db, manual(db));
    const calls: number[] = [];
    let refusedAt = 0;
    const invokeLimited: typeof invoke = async (...args) => {
      const p = args[3][0].paragraph;
      calls.push(p);
      if (p === 15 && !refusedAt) {
        refusedAt = Date.now();
        throw new PlamoRateLimit(1200);
      }
      if (p === 15) assert.ok(Date.now() - refusedAt >= 1200);
      return invoke(...args);
    };
    const first = worker(invokeLimited);
    await first.dispatch("translation");
    const pending = first.dispatch("translation");
    const poll = { action: "poll", id };
    for (
      let i = 0;
      i < 250 &&
      (!refusedAt || !db.one("SELECT 1 FROM translation_parts WHERE first=27"));
      i++
    )
      await sleep(20);
    assert.equal(translationJob(db, poll).done, 15);
    await first.worker.shutdown();
    const second = worker(invokeLimited);
    await Promise.all([pending, second.dispatch("translation")]);
    assert.equal(translationJob(db, poll).done, 39);
    assert.deepEqual(
      calls.sort((a, b) => a - b),
      [0, 3, 15, 15, 27],
    );
  },
);
test(
  "daily limits and repeated refusals stop without spinning",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const { id } = translationJob(db, manual(db));
    let calls = 0;
    const runner = worker(async () => {
      calls++;
      throw new PlamoRateLimit(calls === 1 ? 86400000 : 50);
    });
    await runner.dispatch("translation");
    assert.equal(calls, 1);
    assert.equal(translationJob(db, { id, action: "poll" }).status, "failed");
    translationJob(db, { id, action: "retry" });
    await runner.dispatch("translation");
    assert.equal(calls, 4);
    assert.equal(translationJob(db, { id, action: "poll" }).status, "failed");
  },
);

test(
  "a pause during Retry-After prevents another provider call",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const { id } = translationJob(db, manual(db));
    let calls = 0;
    const runner = worker(async (...args) => {
      if (++calls === 1) {
        translationJob(db, { action: "pause", id });
        throw new PlamoRateLimit(60);
      }
      return invoke(...args);
    });
    await runner.dispatch("translation");
    assert.equal(translationJob(db, { action: "poll", id }).status, "paused");
    assert.equal(calls, 1);
    translationJob(db, { action: "resume", id });
    await runner.dispatch("translation");
    assert.equal(translationJob(db, { action: "poll", id }).done, 3);
  },
);

test(
  "completed translations reopen without their provider, but cannot bypass source permissions",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const input = { ...manual(db), paragraph: 5 };
    const { id } = translationJob(db, input);
    const service = worker(invoke);
    await service.dispatch("translation");
    const poll = { action: "poll", id };
    const saved = translationJob(db, poll);
    assert.equal(saved.status, "ready");
    assert.equal(saved.start, 5);
    const before = process.env.YOMU_MOCK;
    try {
      delete process.env.YOMU_MOCK;
      assert.deepEqual(translationJob(db, poll), saved);
      assert.deepEqual(translationJob(db, { action: "retry", id }), saved);
      assert.throws(() => translationJob(db, input), { status: 403 });
      process.env.YOMU_MOCK = "1";
      configure(db, {
        ai: {
          revision: 0,
          profiles: [
            {
              id: "current",
              name: "current",
              provider: "mock",
              model: "mock-fast",
            },
          ],
          assignments: { translation: "current" },
        },
      });
      delete process.env.YOMU_MOCK;
      assert.deepEqual(translationJob(db, poll), saved);
      assert.throws(() => translationJob(db, input), { status: 409 });
      assert.equal(await service.dispatch("translation"), false);
      db.put("sources", { ...source, blocked: true });
      assert.throws(() => translationJob(db, poll), { status: 403 });
    } finally {
      process.env.YOMU_MOCK = before;
    }
  },
);

test(
  "a long paragraph splits at a sentence and remains one translation anchor",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const first = "A".repeat(2650) + ".";
    const second = " " + "B".repeat(2500) + "!";
    const long = first + second;
    ingest(db, source, {
      ...feed,
      items: [{ ...feed.items[0], paragraphs: [long, "Next."] }],
    });
    const [a] = db.all("articles");
    const { id } = translationJob(db, {
      action: "start",
      articleId: a.id,
      revision: a.revision,
      provider: "mock",
    });
    const quotes: string[] = [];
    const runner = worker(async (_db, _provider, _prompt, refs) => {
      const [ref] = refs;
      quotes.push(ref.quote);
      return JSON.stringify({
        [ref.paragraph]: ["前半。", "後半。", "次。"][quotes.length - 1],
      });
    });
    while (await runner.dispatch("translation")) {}
    assert.deepEqual(quotes, [first, second, "Next."]);
    const result = translationJob(db, { id, action: "poll" });
    assert.deepEqual(result.paragraphs, ["前半。後半。", "次。"]);
    assert.equal(result.total, 2);
  },
);

test(
  "code stays verbatim and out of the translation prompt, including across revisions",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    const long = "    metadata()\n".repeat(310);
    const item = {
      ...feed.items[0],
      paragraphs: ["Before", "print('secret')", "After", long],
      codeBlocks: { 1: "python", 3: "" },
    };
    ingest(db, source, { ...feed, items: [item] });
    const [article] = db.all("articles");
    const input = {
      provider: "mock",
      articleId: article.id,
      revision: article.revision,
    };
    let calls = 0;
    const call: typeof invoke = async (_db, _provider, prompt, refs) => {
      calls++;
      assert.deepEqual(JSON.parse(prompt.user), { 0: "Before", 2: "After" });
      assert.deepEqual(
        refs.map((c) => c.paragraph),
        [0, 2],
      );
      return JSON.stringify({ 0: "前", 2: "後" });
    };
    const expected = ["前", item.paragraphs[1], "後", long];
    assert.deepEqual((await translate(db, input, call)).paragraphs, expected);
    assert.deepEqual(
      (await translate(db, { ...input, start: 3 }, call)).paragraphs,
      [long],
    );
    const { id } = translationJob(db, { action: "start", ...input });
    const runner = worker(call);
    while (await runner.dispatch("translation")) {}
    const result = translationJob(db, { id, action: "poll" });
    assert.deepEqual(result.paragraphs, expected);
    assert.equal(result.done, 4);
    assert.equal(calls, 2);
    ingest(db, source, {
      ...feed,
      items: [{ ...item, codeBlocks: undefined }],
    });
    assert.equal(db.article(article.id).codeBlocks, undefined);
    assert.deepEqual(
      db.article(article.id, article.revision).codeBlocks,
      item.codeBlocks,
    );
    assert.equal(db.article(article.id).revision, article.revision + 1);
    ingest(db, source, { ...feed, items: [item] });
    assert.equal(
      db.article(article.id, article.revision + 1).codeBlocks,
      undefined,
    );
  },
);

test(
  "automatic RSS translations preserve a code block between prose paragraphs",
  { timeout: 15000 },
  async (t) => {
    const { db, worker } = await fixture(t);
    configure(db, { rss });
    const code = "\t// no translation\n\treturn 1;";
    const item = {
      ...feed.items[0],
      paragraphs: ["First", code, "Last"],
      codeBlocks: { 1: "js" },
    };
    ingest(db, source, { ...feed, items: [item] });
    const runner = worker(async (...args) => {
      if (args[4] !== "TRANSLATE") return invoke(...args);
      assert.deepEqual(
        args[3].map((r) => r.paragraph),
        [0, 2],
      );
      return JSON.stringify({ 0: "最初", 2: "最後" });
    });
    await runner.dispatch("prepare");
    const [a] = db.all("articles");
    assert.equal(a.rss?.status, "ready");
    assert.deepEqual(a.rss?.translation, ["最初", code, "最後"]);
  },
);

test("saving a foreign page starts durable translation without a reader or a summary", async (t) => {
  const { db, worker } = await fixture(t);
  configure(db, {
    ai: {
      revision: 0,
      profiles: [
        { id: "a", name: "translation", provider: "mock", model: "mock-fast" },
      ],
      assignments: { translation: "a" },
    },
  });
  const collector = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<html><article><h1>Ports</h1><h2>On the coast</h2><p>Walk along the ocean.</p><pre>echo ok</pre></article></html>",
    ),
  }));
  const a = await collector.later(
    { url: "https://example.org/saved" },
    "fixture",
  );
  assert.equal(a.reading?.brief, undefined);
  assert.deepEqual(a.headings, { 0: 2 });
  let calls = 0;
  const service = worker(async (...args) => {
    calls++;
    return invoke(...args);
  });
  assert.equal(await service.dispatch("translation"), true);
  const input = {
    action: "start",
    articleId: a.id,
    revision: a.revision,
    provider: "mock",
    model: "mock-fast",
  };
  const job = translationJob(db, input);
  assert.equal(job.status, "ready");
  assert.equal(job.paragraphs[2], "echo ok");
  assert.ok(job.paragraphs[0].endsWith("On the coast"));
  assert.equal(await service.dispatch("translation"), false);
  assert.equal(calls, 1);
});
