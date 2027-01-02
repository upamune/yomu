import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { modelCatalog } from "../services/ai/catalog.ts";
import { ask, enabled, invoke } from "../services/ai/chat.ts";
import { validateAI, validateModel } from "../services/ai/profiles.ts";
import { translate } from "../services/ai/translate.ts";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";

function fixture(t: TestContext) {
  const db = new Store();
  const original = process.env;
  const fetch = globalThis.fetch;
  const env = { ...original };
  for (const name of Object.keys(env)) {
    if (name.startsWith("VAMP_")) delete env[name];
  }
  process.env = {
    ...env,
    VAMP_BASE_URL: "https://inference.example.com/v1/",
    VAMP_MODEL: "lab/org/fast",
    VAMP_API_KEY: "fixture-only",
    VAMP_TRANSLATE_MODEL: "lab/org/translation",
    AI_JOB_MAX_YEN: "5",
    AI_MONTHLY_YEN: "10",
  };
  t.after(() => {
    db.db.close();
    process.env = original;
    globalThis.fetch = fetch;
  });
  return db;
}

test("vamp requires an HTTPS inference endpoint, a base model and one key source", (t) => {
  fixture(t);
  const valid = process.env;
  assert.ok(enabled().includes("vamp"));
  for (const patch of [
    { VAMP_MODEL: "", VAMP_CHAT_MODEL: "chat-only" },
    { VAMP_API_KEY: "" },
    { VAMP_API_KEY: "line\nbreak" },
    { VAMP_API_KEY_FILE: "/unused" },
    ...[
      "",
      "bad",
      "http://example.org/v1",
      "https://user:pw@example.org/v1",
      "https://example.org/admin",
      "https://example.org/v1?q=1",
      "https://example.org/v1#x",
    ].map((VAMP_BASE_URL) => ({ VAMP_BASE_URL })),
  ]) {
    process.env = { ...valid, ...patch };
    assert.ok(!enabled().includes("vamp"));
  }
  validateModel("vamp", "DeepSeek V4.1 Flash Latest");
  for (const invalid of ["bad ", "bad//name", "../name", "a".repeat(161)])
    assert.throws(() => validateModel("vamp", invalid));
});

test("vamp keeps connection details on the host, honors profiles, source permission and budget", async (t) => {
  const db = fixture(t);
  const dir = mkdtempSync(join(tmpdir(), "yomu-vamp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "credential");
  delete process.env.VAMP_API_KEY;
  process.env.VAMP_API_KEY_FILE = file;
  assert.ok(!enabled().includes("vamp"));
  writeFileSync(file, "first-fixture\n", { mode: 0o600 });
  const settings = await modelCatalog().withModels(db.settings);
  assert.deepEqual(settings.models?.vamp, [
    "lab/org/fast",
    "lab/org/translation",
  ]);
  assert.doesNotMatch(
    JSON.stringify(settings),
    /inference\.example|first-fixture|yomu-vamp-/,
  );
  const provider = "vamp";
  const collector = new Collector(db, async (url) => ({
    url,
    headers: {},
    status: 200,
    bytes: Buffer.from(
      "<rss><channel><title>Test</title><item><guid>1</guid><title>Boat</title><link>/boat</link><description>The boat leaves at three.</description></item></channel></rss>",
    ),
  }));
  const source = await collector.subscribe({ url: "https://example.org/feed" });
  const [article] = db.all("articles");
  const ai = validateAI(
    {
      revision: 0,
      profiles: [
        { id: "daily", name: "日常", provider, model: "lab/team/chat" },
      ],
      assignments: { article: "daily" },
    },
    undefined,
    settings.providers,
  );
  db.settings = { ...db.settings, ai };
  let count = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(db.db.isTransaction, false);
    assert.equal(
      String(url),
      "https://inference.example.com/v1/chat/completions",
    );
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    const chat = ++count === 1;
    assert.equal(
      new Headers(options?.headers).get("authorization"),
      chat ? "Bearer first-fixture" : "Bearer rotated-fixture",
    );
    const payload = JSON.parse(String(options?.body));
    assert.equal(payload.model, chat ? "lab/team/chat" : "lab/org/translation");
    assert.equal(payload.stream, false);
    assert.equal(payload.response_format.type, "json_object");
    assert.equal(payload.max_tokens, chat ? 2000 : 8192);
    const content = chat
      ? '{"text":"午後3時","citations":[1]}'
      : '{"0":"午後3時に出ます。"}';
    return Response.json({ choices: [{ message: { content } }] });
  };
  const req = {
    provider,
    web: false,
    question: "出航時刻は？",
    articleIds: [article.id],
  };
  db.put("sources", { ...source, blocked: true });
  await assert.rejects(ask(db, req));
  assert.equal(count, 0);
  db.put("sources", source);
  const reply = await ask(db, req);
  assert.equal(reply.citations?.[0].articleId, article.id);
  writeFileSync(file, "rotated-fixture\n");
  const result = await translate(db, {
    provider,
    articleId: article.id,
    revision: article.revision,
  });
  assert.deepEqual(result.paragraphs, ["午後3時に出ます。"]);
  await assert.rejects(ask(db, req), /上限/);
  assert.equal(count, 2);
});

test("vamp failures never expose the upstream response or retry with a second provider", async (t) => {
  const db = fixture(t);
  process.env.AI_MONTHLY_YEN = "30";
  let count = 0;
  const failures = [
    () => new Response("private details", { status: 429 }),
    () => new Response("private details"),
    () => Response.json(null),
    () => Response.json({ choices: [] }),
    () => {
      throw Error("private details");
    },
  ];
  for (const reply of failures) {
    globalThis.fetch = async () => {
      count++;
      return reply();
    };
    await assert.rejects(
      invoke(db, "vamp", { system: "JSON", user: "fixture" }, [], "CHAT"),
      (error: Error & { status?: number }) =>
        error.status === 502 &&
        !/private|fixture-only|inference\.example/.test(error.message),
    );
  }
  assert.equal(count, failures.length);
});
