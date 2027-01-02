import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { modelCatalog } from "../services/ai/catalog.ts";
import { ask, enabled, invoke } from "../services/ai/chat.ts";
import { validateAI, validateModel } from "../services/ai/profiles.ts";
import { translate } from "../services/ai/translate.ts";
import { configureVamp, vampTransport } from "../services/ai/vamp.ts";
import { api } from "../services/host/api.ts";
import { issue } from "../services/host/auth.ts";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";

const baseUrl = "https://inference.example.com/v1";
const connection = { baseUrl, apiKey: "fixture-only" };
const catalogData = {
  object: "list",
  data: [
    { id: "lab/team/chat", owned_by: "private metadata" },
    { id: "lab/team/chat" },
    null,
    {},
    { id: 42 },
    { id: "../invalid" },
    { id: "fixture-only" },
    { id: "clef-2:cloud" },
    { id: "DeepSeek V4.1 Flash Latest" },
  ],
};
function reply(body: unknown = catalogData, status = 200) {
  return {
    url: baseUrl,
    headers: {},
    status,
    bytes: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
  };
}
function fixture(t: TestContext) {
  const db = new Store();
  const original = process.env;
  const transport = vampTransport.request;
  process.env = { ...original };
  delete process.env.AI_MONTHLY_YEN;
  delete process.env.AI_JOB_MAX_YEN;
  vampTransport.request = async () => reply();
  t.after(() => {
    db.db.close();
    process.env = original;
    vampTransport.request = transport;
  });
  return db;
}
test("vamp rejects private destinations before opening a connection", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  for (const host of ["127.0.0.1", "[::1]", "169.254.169.254", "10.0.0.1"]) {
    await assert.rejects(
      configureVamp(db, { ...connection, baseUrl: "https://" + host + "/v1" }),
    );
  }
  assert.ok(!enabled(db).includes("vamp"));
});

test("only a registered device or same-origin browser can connect, replace or disconnect vamp", async (t) => {
  const db = fixture(t);
  const server = api(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const device = {
    Authorization: "Bearer " + issue(db, "phone", "device").token,
  };
  const web = {
    cookie: "yomu=" + issue(db, "browser", "web").token,
    origin: "http://localhost:3000",
  };
  const put = async (
    body: unknown,
    credentials: Record<string, string> = {},
  ) => {
    const res = await fetch(origin + "/v1/vamp", {
      method: "PUT",
      headers: { "content-type": "application/json", ...credentials },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    assert.doesNotMatch(text, /fixture-only|private metadata|bad-key|apiKey/i);
    return { status: res.status, data: JSON.parse(text) };
  };
  let calls = 0;
  vampTransport.request = async (url, headers, post) => {
    calls++;
    assert.equal(db.db.isTransaction, false);
    assert.equal(url, baseUrl + "/models");
    assert.equal(post, undefined);
    const auth = new Headers(headers).get("authorization");
    if (auth === "Bearer bad-key") return reply("private metadata", 401);
    assert.equal(auth, "Bearer fixture-only");
    return reply();
  };
  assert.equal((await put(connection)).status, 401);
  assert.equal((await put(connection, web)).status, 403);
  assert.equal(
    (
      await put(connection, {
        Authorization: "Bearer " + issue(db, "mcp", "mcp").token,
      })
    ).status,
    401,
  );
  for (const invalid of [
    { disconnect: true, ...connection },
    { baseUrl },
    { ...connection, apiKey: "line\nbreak" },
    { ...connection, apiKey: "  " },
    ...[
      "",
      "bad",
      "http://example.org/v1",
      "https://user:pw@example.org/v1",
      "https://example.org/admin",
      "https://example.org/v1?q=1",
      "https://example.org/admin/../v1",
      "https://example.org:8443/v1",
      "https://example.org/v1#x",
    ].map((baseUrl) => ({ ...connection, baseUrl })),
  ])
    assert.ok((await put(invalid, device)).status >= 400);
  assert.equal(calls, 0);
  const connected = await put(
    { ...connection, baseUrl: "https://inference.example.com/" },
    device,
  );
  assert.equal(connected.status, 200);
  assert.equal(calls, 1, "reuse the verified list for the settings response");
  assert.equal(connected.data.vampBaseUrl, baseUrl);
  assert.deepEqual(connected.data.models.vamp, [
    "lab/team/chat",
    "DeepSeek V4.1 Flash Latest",
  ]);
  assert.ok(enabled(db).includes("vamp"));
  const row = db.one("SELECT value FROM config WHERE key='vamp'")!;
  assert.doesNotMatch(row.value, /fixture-only/);
  assert.match(db.open(row.value), /fixture-only/);
  assert.doesNotMatch(JSON.stringify(db.settings), /fixture-only/);
  assert.ok(
    (await put({ ...connection, apiKey: "bad-key" }, device)).status >= 400,
  );
  const sync = await fetch(origin + "/v1/changes?after=0", { headers: device });
  const data = await sync.text();
  assert.doesNotMatch(data, /fixture-only|bad-key|private metadata/);
  assert.equal(JSON.parse(data).settings.vampBaseUrl, baseUrl);
  assert.match(
    db.open(db.one("SELECT value FROM config WHERE key='vamp'")!.value),
    /fixture-only/,
  );
  const disconnected = await put(
    { disconnect: true },
    { ...web, "X-Yomu": "1" },
  );
  assert.equal(disconnected.status, 200);
  assert.equal(disconnected.data.vampBaseUrl, undefined);
  assert.ok(!enabled(db).includes("vamp"));
  assert.equal(db.one("SELECT value FROM config WHERE key='vamp'"), undefined);
});

test("a pending connection cannot undo a disconnect from another device", async (t) => {
  const db = fixture(t);
  await configureVamp(db, connection);
  const pending = Promise.withResolvers<ReturnType<typeof reply>>();
  vampTransport.request = () => pending.promise;
  const replacing = configureVamp(db, { ...connection, apiKey: "replacement" });
  await configureVamp(db, { disconnect: true });
  pending.resolve(reply());
  await assert.rejects(replacing, { status: 409 });
  assert.ok(!enabled(db).includes("vamp"));
});

test("model discovery shares concurrent requests and isolates rotations, stale responses and other libraries", async (t) => {
  const db = fixture(t);
  await configureVamp(db, connection);
  const other = new Store();
  t.after(() => other.db.close());
  assert.ok(!enabled(other).includes("vamp"));
  const catalog = modelCatalog(db);
  const sync = () => catalog.withModels(db.settings);
  let count = 0;
  const delayed = Promise.withResolvers<ReturnType<typeof reply>>();
  vampTransport.request = async (url, headers) => {
    assert.equal(db.db.isTransaction, false);
    count++;
    if (new Headers(headers).get("authorization") === "Bearer rotated")
      return reply({ data: [{ id: "lab/new" }] });
    return delayed.promise;
  };
  const old = Promise.all([sync(), sync()]);
  assert.equal(count, 1);
  await configureVamp(db, { ...connection, apiKey: "rotated" });
  assert.deepEqual((await sync()).models?.vamp, ["lab/new"]);
  delayed.resolve(reply());
  await old;
  assert.deepEqual((await sync()).models?.vamp, ["lab/new"]);
  assert.equal(count, 3);
  validateModel("vamp", "DeepSeek V4.1 Flash Latest");
  for (const invalid of ["bad ", "bad//name", "../name", "a".repeat(161)])
    assert.throws(() => validateModel("vamp", invalid));
});

test("vamp discovery failures preserve saved choices without blocking sync or retrying on every request", async (t) => {
  const db = fixture(t);
  await configureVamp(db, connection);
  const settings = {
    ...db.settings,
    ai: {
      revision: 1,
      profiles: [
        { id: "daily", name: "日常", provider: "vamp", model: "saved" },
      ],
      assignments: { default: "daily" },
    },
  };
  for (const respond of [
    () => reply("private", 401),
    () => reply("private"),
    () => reply({ data: null }),
    () => {
      throw Error("private");
    },
  ]) {
    const catalog = modelCatalog(db);
    let calls = 0;
    vampTransport.request = async () => {
      calls++;
      return respond();
    };
    for (let i = 0; i < 2; i++) {
      const sync = await catalog.withModels(settings);
      assert.deepEqual(sync.models?.vamp, ["saved"]);
      assert.doesNotMatch(JSON.stringify(sync), /private|fixture-only/);
    }
    assert.equal(calls, 1);
  }
  vampTransport.request = async () => reply({ data: [] });
  assert.deepEqual(
    (await modelCatalog(db).withModels(settings)).models?.vamp,
    [],
  );
});

test("vamp only sends to the selected profile, respects source permission and does not use metered budgets", async (t) => {
  const db = fixture(t);
  await configureVamp(db, connection);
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
        {
          id: "translation",
          name: "翻訳",
          provider,
          model: "lab/org/translation",
        },
      ],
      assignments: { article: "daily", translation: "translation" },
    },
    undefined,
    enabled(db),
  );
  db.settings = { ...db.settings, ai };
  let count = 0;
  vampTransport.request = async (url, headers, body) => {
    assert.equal(db.db.isTransaction, false);
    assert.equal(url, baseUrl + "/chat/completions");
    assert.equal(
      new Headers(headers).get("authorization"),
      "Bearer fixture-only",
    );
    const chat = ++count === 1;
    const payload = JSON.parse(String(body));
    assert.equal(payload.model, chat ? "lab/team/chat" : "lab/org/translation");
    assert.equal(payload.stream, false);
    assert.equal(payload.response_format.type, "json_object");
    assert.equal(payload.max_tokens, chat ? 2000 : 8192);
    const content = chat
      ? '{"text":"午後3時","citations":[1]}'
      : '{"0":"午後3時に出ます。"}';
    return reply({ choices: [{ message: { content } }] });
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
  const answer = await ask(db, req);
  assert.equal(answer.citations?.[0].articleId, article.id);
  const result = await translate(db, {
    provider,
    articleId: article.id,
    revision: article.revision,
  });
  assert.deepEqual(result.paragraphs, ["午後3時に出ます。"]);
  await assert.rejects(
    invoke(db, provider, { system: "JSON", user: "fixture" }, [], "CHAT"),
    (error: Error) => /モデル|プロファイル/.test(error.message),
  );
  assert.equal(db.one("SELECT COUNT(*) AS n FROM usage")?.n, 0);
  assert.equal(count, 2);
});

test("vamp failures never expose the upstream response or retry with a second provider", async (t) => {
  const db = fixture(t);
  await configureVamp(db, connection);
  let count = 0;
  const failures = [
    () => reply("private details", 307),
    () => reply("private details", 429),
    () => reply("private details"),
    () => reply(null),
    () => reply({ choices: [] }),
    () => {
      throw Error("private details");
    },
  ];
  for (const respond of failures) {
    vampTransport.request = async () => {
      count++;
      return respond();
    };
    await assert.rejects(
      invoke(
        db,
        "vamp",
        { system: "JSON", user: "fixture" },
        [],
        "CHAT",
        undefined,
        "lab/team/chat",
      ),
      (error: Error & { status?: number }) =>
        error.status === 502 &&
        !/private|fixture-only|inference\.example/.test(error.message),
    );
  }
  assert.equal(count, failures.length);
});
