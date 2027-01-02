import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { api } from "../services/host/api.ts";
import { issue } from "../services/host/auth.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import {
  ask,
  bridgeJob,
  completeJob,
  enabled,
  invoke,
} from "../services/ai/chat.ts";
import { configure } from "../services/host/library.ts";
import { prepareNext } from "../services/ai/brief.ts";
import { translate } from "../services/ai/translate.ts";
import { PlamoRateLimit } from "../services/ai/plamo.ts";
import { modelCatalog } from "../services/ai/catalog.ts";
import { subscriptions } from "../services/ai/subscription.ts";

const clients = {
  chatgpt: "YOMU_CODEX_CLI",
  claude: "YOMU_CLAUDE_CLI",
  gemini: "YOMU_AGY_CLI",
  "ollama-cloud": "YOMU_OLLAMA_CLI",
};

const cloudTag = {
  name: "test:cloud",
  remote_host: "https://ollama.com:443",
  remote_model: "test",
  capabilities: ["completion", "thinking"],
};

function mockTags(t: TestContext, tag = cloudTag) {
  return t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      assert.equal(url, "http://127.0.0.1:11434/api/tags");
      assert.equal(init.redirect, "error");
      assert.equal(init.body, undefined);
      return Response.json({ models: [tag] });
    },
  );
}

function fixture(t: TestContext, mode = "ok") {
  const db = new Store();
  const dir = mkdtempSync(join(tmpdir(), "yomu-test-"));
  const marker = join(dir, "calls");
  const old = { ...process.env };
  t.after(() => {
    db.db.close();
    process.env = old;
    rmSync(dir, { force: true, recursive: true });
  });
  process.env.YOMU_LOCAL_OLLAMA_MODEL = "fixture";
  process.env.YOMU_OLLAMA_CLOUD_MODEL = cloudTag.name;
  process.env.OLLAMA_HOST = "https://example.invalid";
  process.env.YOMU_KEY =
    process.env.OLLAMA_API_KEY =
    process.env.OPENAI_API_KEY =
    process.env.ANTHROPIC_API_KEY =
    process.env.GEMINI_API_KEY =
      "private";
  for (const id of subscriptions) {
    const file = join(dir, id + ".cjs");
    process.env[clients[id]] = file;
    writeFileSync(
      file,
      `#!${process.execPath}
const fs=require("node:fs");
const args=process.argv.slice(2);
const id=${JSON.stringify(id)}, mode=${JSON.stringify(mode)};
if (Object.values(process.env).includes("private") || args.join(" ").includes("ferry")) process.exit(1);
if (args.includes("status")) {
  if(id==="chatgpt") console.error(mode==="key"?"using API key":"Logged in using ChatGPT");
  else console.log(JSON.stringify({loggedIn:true,authMethod:mode==="key"?"api_key":"claude.ai"}));
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(marker)},process.cwd()+"\\n");
const data=fs.readFileSync(0,"utf8");
if(!data.includes("ferry")) process.exit(2);
if(mode==="profiles" && id!=="ollama-cloud" && args[args.indexOf("--model")+1]!=="test-model") process.exit(9);
if(mode==="error") { console.error(data);process.exit(1); }
const answer=data.includes("翻訳してください")?{"0":"フェリー"}:
 data.includes("summary")?{summary:"要点",topics:["話題"],questions:["なぜ？","いつ？"]}:
 {text:"回答",citations:[mode==="invalid"?5:1]};
if(id==="chatgpt"){
 if(!args.includes("--ephemeral") || !args.includes("shell_tool") || !fs.existsSync("schema.json")) process.exit(3);
 fs.writeFileSync("answer.json",JSON.stringify(answer));
} else if(id==="claude"){
 if(args[args.indexOf("--tools")+1]!=="" || !args.includes("--no-session-persistence")) process.exit(4);
 console.log(JSON.stringify({structured_output:answer}));
} else if(id==="ollama-cloud"){
 if(args[0]!=="run" || args[1]!=="test:cloud" || !args.includes("--hidethinking") ||
    process.env.OLLAMA_HOST!=="http://127.0.0.1:11434" || process.env.OLLAMA_NOHISTORY!=="1" ||
    !data.includes('"additionalProperties":false')) process.exit(6);
 console.log("\`\`\`json\\n"+JSON.stringify(answer)+"\\n\`\`\`");
} else {
 if(JSON.parse(data).event!=="user" || args.includes("--json-schema") || !args.includes("--sandbox")) process.exit(5);
 console.log(JSON.stringify({event:"message",text:"discard"}));
 console.log(JSON.stringify({event:"result",result:{status:"SUCCESS",response:JSON.stringify(answer)}}));
}`,
      { mode: 0o700 },
    );
  }
  const article = () =>
    new Collector(db, async (url) => ({
      url,
      status: 200,
      headers: {},
      bytes: Buffer.from("<article><p>The ferry</p></article>"),
    })).later({ url: "https://example.org/ferry" }, "test");
  return { db, dir, marker, article };
}
for (const provider of subscriptions) {
  test(provider + " passes the chosen model to its CLI", async (t) => {
    const { db, article } = fixture(t, "profiles");
    if (provider === "ollama-cloud") {
      mockTags(t);
      process.env.YOMU_OLLAMA_CLOUD_MODEL = "default:cloud";
    }
    const model = provider === "ollama-cloud" ? cloudTag.name : "test-model";
    configure(db, {
      ai: {
        revision: 0,
        profiles: [{ id: "qa", name: "質問", provider, model }],
        assignments: { article: "qa" },
      },
    });
    const a = await article();
    const response = await ask(db, {
      provider,
      articleIds: [a.id],
      question: "質問",
    });
    assert.equal(response.model, model);
  });
  test(
    provider +
      " uses private stdin for cited answers, translation and one brief per save",
    async (t) => {
      const { db, article, marker } = fixture(t);
      if (provider === "ollama-cloud") mockTags(t);
      assert.equal(enabled(db)[0], "ollama");
      configure(db, { later: { provider, minimum: 0 } });
      const a = await article();
      const request = { provider, question: "質問", articleIds: [a.id] };
      const result = await ask(db, request);
      assert.equal(result.citations[0].articleId, a.id);
      assert.deepEqual(
        (
          await translate(db, {
            provider,
            articleId: a.id,
            revision: a.revision,
          })
        ).paragraphs,
        ["フェリー"],
      );
      await prepareNext(db);
      assert.equal(db.article(a.id).reading?.brief?.status, "ready");
      assert.equal(await prepareNext(db), false);
      const source = db.get("sources", a.sourceId)!;
      db.put("sources", { ...source, blocked: true });
      await assert.rejects(ask(db, request), /送信できません/);
      const calls = readFileSync(marker, "utf8").trim().split("\n");
      assert.equal(calls.length, 3);
      assert.ok(calls.every((dir) => !existsSync(dir)));
      assert.equal(db.rows("SELECT * FROM ai_jobs").length, 0);
      assert.equal(db.rows("SELECT * FROM usage").length, 0);
    },
  );
}
test("Ollama Cloud refuses local, untrusted and attachment-capable tags before sending any text", async (t) => {
  const { db, article, marker } = fixture(t);
  const a = await article();
  const req = {
    provider: "ollama-cloud",
    question: "時刻は？",
    articleIds: [a.id],
  };
  for (const tag of [
    { ...cloudTag, remote_host: "", remote_model: "" },
    { ...cloudTag, remote_host: "https://ollama.com.example.org" },
    { ...cloudTag, name: "other:cloud" },
    { ...cloudTag, capabilities: ["embedding"] },
    { ...cloudTag, capabilities: ["completion", "vision"] },
  ]) {
    const tags = mockTags(t, tag);
    await assert.rejects(ask(db, req), /テキスト専用/);
    tags.mock.restore();
  }
  process.env.YOMU_OLLAMA_CLOUD_MODEL = "local:latest";
  await assert.rejects(ask(db, req), /Cloud モデル/);
  assert.equal(existsSync(marker), false);
});

test("an Ollama Cloud CLI error cannot switch to API billing or local inference", async (t) => {
  const { db, article } = fixture(t, "error");
  const a = await article();
  process.env.OLLAMA_MODEL = "paid";
  process.env.YOMU_BRIDGE_PROVIDERS = "ollama-cloud";
  const calls = mockTags(t);
  await assert.rejects(
    ask(db, {
      provider: "ollama-cloud",
      question: "時刻は？",
      articleIds: [a.id],
    }),
    /Ollama Cloud のログイン/,
  );
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(db.rows("SELECT * FROM usage").length, 0);
  assert.equal(db.rows("SELECT * FROM ai_jobs").length, 0);
});

test("Ollama Cloud uses its own bridge scope even when an API key is present", async (t) => {
  const { db, article } = fixture(t);
  delete process.env.YOMU_OLLAMA_CLI;
  delete process.env.YOMU_LOCAL_OLLAMA_MODEL;
  delete process.env.YOMU_BRIDGE_PROVIDERS;
  delete process.env.OLLAMA_MODEL;
  assert.ok(!enabled(db).includes("ollama-cloud"));
  process.env.YOMU_BRIDGE_PROVIDERS = "ollama-cloud";
  assert.ok(enabled(db).includes("ollama-cloud"));
  assert.ok(!enabled(db).includes("ollama"));
  process.env.OLLAMA_MODEL = "paid";
  const a = await article();
  const server = api(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const provider = "ollama-cloud";
  const post = (token: string, action: string, body: object = {}) =>
    fetch(origin + "/v1/bridge/" + action, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ provider, ...body }),
    });
  const local = issue(db, "local", "bridge", ["ollama"]);
  const cloud = issue(db, "cloud", "bridge", [provider]);
  const pending = translate(db, {
    provider,
    articleId: a.id,
    revision: a.revision,
  });
  assert.equal((await post(local.token, "claim")).status, 403);
  const job = await (await post(cloud.token, "claim")).json();
  assert.equal(job.purpose, "TRANSLATE");
  const answer = { id: job.id, response: JSON.stringify({ "0": "フェリー" }) };
  assert.equal((await post(local.token, "finish", answer)).status, 403);
  assert.equal((await post(cloud.token, "finish", answer)).status, 200);
  assert.deepEqual((await pending).paragraphs, ["フェリー"]);
  assert.equal(db.rows("SELECT * FROM usage").length, 0);
  delete process.env.YOMU_BRIDGE_PROVIDERS;
  assert.ok(enabled(db).includes("ollama-cloud"));
});

test("missing subscription never falls back to bridge, API keys or Ollama", async (t) => {
  const { db, article, marker } = fixture(t, "key");
  const a = await article();
  process.env.YOMU_BRIDGE_PROVIDERS = "chatgpt,claude";
  for (const provider of ["chatgpt", "claude"])
    await assert.rejects(
      ask(db, { provider, question: "質問", articleIds: [a.id] }),
      /ログイン/,
    );
  assert.equal(existsSync(marker), false);
  assert.equal(db.rows("SELECT * FROM ai_jobs").length, 0);
});
test("revocation while checking the login prevents sending the excerpt", async (t) => {
  const { db, article, marker } = fixture(t);
  const a = await article();
  const pending = ask(db, {
    provider: "chatgpt",
    question: "質問",
    articleIds: [a.id],
  });
  db.put("sources", { ...db.get("sources", a.sourceId)!, blocked: true });
  await assert.rejects(pending, /送信できません/);
  assert.equal(existsSync(marker), false);
});
test("CLI failures do not disclose private excerpts or diagnostics", async (t) => {
  const { db, article } = fixture(t, "error");
  const a = await article();
  await assert.rejects(
    ask(db, { provider: "gemini", question: "質問", articleIds: [a.id] }),
    (error) =>
      error instanceof Error &&
      error.message.includes("Antigravity") &&
      !error.message.includes("ferry"),
  );
});
test("out of range citations are rejected", async (t) => {
  const { db, article } = fixture(t, "invalid");
  const a = await article();
  await assert.rejects(
    ask(db, { provider: "claude", question: "質問", articleIds: [a.id] }),
  );
  assert.equal(
    db.all("messages").filter((m) => m.role === "assistant").length,
    0,
  );
});
test("bridge uses the requested provider and preserves paragraph indexes", async (t) => {
  const { db, article } = fixture(t);
  delete process.env.YOMU_AGY_CLI;
  process.env.YOMU_BRIDGE_PROVIDERS = "gemini";
  const a = await article();
  configure(db, {
    ai: {
      revision: 0,
      profiles: [
        { id: "tr", name: "訳", provider: "gemini", model: "gemini-test" },
      ],
      assignments: { translation: "tr" },
    },
  });
  const pending = translate(db, {
    provider: "gemini",
    articleId: a.id,
    revision: a.revision,
  });
  assert.deepEqual(bridgeJob(db, "claude"), {});
  const job = bridgeJob(db, "gemini");
  assert.equal(job.model, "gemini-test");
  assert.equal(job.purpose, "TRANSLATE");
  assert.deepEqual(job.paragraphs, [0]);
  completeJob(db, "gemini", job.id!, JSON.stringify({ "0": "フェリー" }));
  assert.deepEqual((await pending).paragraphs, ["フェリー"]);
  delete process.env.YOMU_BRIDGE_PROVIDERS;
  await assert.rejects(
    invoke(db, "gemini", { system: "", user: "" }, [], "CHAT"),
    /接続先/,
  );
});

for (const auth of ["systemd", "environment"]) {
  test(`AI worker processes a queued request with ${auth} credentials`, async (t) => {
    const { db, dir, article, marker } = fixture(t);
    const a = await article();
    const cli = process.env.YOMU_CLAUDE_CLI!;
    delete process.env.YOMU_CLAUDE_CLI;
    process.env.YOMU_BRIDGE_PROVIDERS = "claude";
    const identity = issue(db, "test", "bridge", ["claude"]);
    const server = api(db).listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    const env: NodeJS.ProcessEnv = {
      YOMU_ORIGIN: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
      YOMU_CLAUDE_CLI: cli,
    };
    if (auth === "systemd") {
      env.CREDENTIALS_DIRECTORY = dir;
      writeFileSync(
        join(env.CREDENTIALS_DIRECTORY, "bridge.json"),
        JSON.stringify(identity),
        { mode: 0o600 },
      );
    } else {
      env.YOMU_BRIDGE_TOKEN = identity.token;
    }
    const waiting = ask(db, {
      provider: "claude",
      question: "質問",
      articleIds: [a.id],
    });
    const child = spawn(process.execPath, ["services/ai/bridge.ts", "claude"], {
      env,
      stdio: "ignore",
    });
    t.after(() => {
      child.kill();
    });
    const answer = await waiting;
    assert.equal(answer.text, "回答");
    assert.equal(answer.citations[0].articleId, a.id);
    assert.equal(db.rows("SELECT * FROM ai_jobs").length, 0);
    assert.equal(readFileSync(marker, "utf8").trim().split("\n").length, 1);
  });
}

test("model lists use one tag lookup, separate local and cloud, and only advertise eligible text models", async (t) => {
  const { db } = fixture(t);
  const requests = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "http://127.0.0.1:11434/api/tags");
    return Response.json({
      models: [
        cloudTag,
        cloudTag,
        {
          ...cloudTag,
          name: "other:cloud",
          remote_host: "https://example.invalid",
        },
        {
          ...cloudTag,
          name: "vision:cloud",
          capabilities: ["completion", "vision"],
        },
        { ...cloudTag, name: "clef-2:cloud" },
        { name: "qwen:small", capabilities: ["completion"] },
        { name: "embed", capabilities: ["embedding"] },
      ],
    });
  });
  const catalog = modelCatalog(db);
  const [a, b] = await Promise.all([
    catalog.withModels(db.settings),
    catalog.withModels(db.settings),
  ]);
  assert.deepEqual(a.models, b.models);
  assert.equal(requests.mock.callCount(), 1);
  assert.deepEqual(a.models?.ollama, ["qwen:small"]);
  assert.deepEqual(a.models?.["ollama-cloud"], [cloudTag.name]);
  assert.ok(a.models?.claude.includes("sonnet"));
  assert.equal(db.settings.models, undefined);
  delete process.env.YOMU_OLLAMA_CLI;
  delete process.env.YOMU_LOCAL_OLLAMA_MODEL;
  process.env.YOMU_BRIDGE_PROVIDERS = "ollama-cloud";
  catalog.report("ollama-cloud", [
    "safe:cloud",
    "clef:cloud",
    "--verbose",
    "a b",
    "unsafe",
  ]);
  const remote = await catalog.withModels(db.settings);
  assert.deepEqual(remote.models?.["ollama-cloud"], ["safe:cloud"]);
  assert.equal(remote.models?.ollama, undefined);
});

test("December Flash uses only the signed-in daemon, with no file arguments or thinking", async (t) => {
  const { db, article, marker } = fixture(t);
  const a = await article();
  const model = "deepseek-v4.1-flash:1214-cloud";
  const remote_model = "deepseek-v4.1-flash:1214";
  const provider = "ollama-cloud";
  const profile = {
    id: "flash",
    name: "Flash",
    provider,
    model,
    reasoning: "none",
  };
  const ai = {
    revision: 0,
    profiles: [profile],
    assignments: { translation: "flash" },
  };
  for (const retired of [
    "deepseek-v4-flash:cloud",
    "deepseek-v4.1-flash:cloud",
    "deepseek-v4.1-flash:1017-cloud",
  ]) {
    assert.throws(() =>
      configure(db, {
        ai: { ...ai, profiles: [{ ...profile, model: retired }] },
      }),
    );
  }
  let sent = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/tags")) {
      const tag = {
        ...cloudTag,
        capabilities: ["completion", "vision", "thinking"],
        name: model,
        remote_model,
      };
      return Response.json({
        models: [
          tag,
          { ...tag, name: "deepseek-v4-flash:cloud" },
          { ...tag, name: "deepseek-v4.1-flash:cloud" },
        ],
      });
    }
    assert.equal(url, "http://127.0.0.1:11434/api/chat");
    const b = JSON.parse(String(init.body));
    assert.equal(b.model, model);
    assert.equal(b.think, sent === 0 ? false : "high");
    assert.equal(b.stream, false);
    assert.equal(b.messages[0].images, undefined);
    sent++;
    return Response.json({ message: { content: '{"0":"フェリー"}' } });
  });
  const settings = await modelCatalog(db).withModels(db.settings);
  assert.deepEqual(settings.models?.[provider], [model]);
  assert.deepEqual(settings.reasoningLevels?.[model], [
    "none",
    "low",
    "high",
    "max",
  ]);
  for (const reasoning of ["none", "high"]) {
    configure(db, {
      ai: { ...ai, revision: sent, profiles: [{ ...profile, reasoning }] },
    });
    const result = await translate(db, {
      provider,
      articleId: a.id,
      revision: a.revision,
    });
    assert.deepEqual(result.paragraphs, ["フェリー"]);
  }
  assert.equal(sent, 2);
  assert.equal(existsSync(marker), false);
});

test("PLaMo uses translation-only requests, honors budget and rejects truncation", async (t) => {
  const { db, article } = fixture(t);
  const a = await article();
  const provider = "plamo";
  const model = "plamo-3.0-translate";
  const p = { id: "ja", name: "翻訳", provider, model };
  const ai = {
    revision: 0,
    profiles: [p],
    assignments: { translation: "ja", rssTranslation: "ja" },
  };
  delete process.env.PLAMO_API_KEY;
  assert.throws(() => configure(db, { ai }));
  process.env.PLAMO_API_KEY = "test";
  process.env.AI_JOB_MAX_YEN = "1";
  process.env.AI_MONTHLY_YEN = "2";
  assert.throws(() =>
    configure(db, { ai: { ...ai, assignments: { default: "ja" } } }),
  );
  assert.throws(() =>
    configure(db, { ai: { ...ai, profiles: [{ ...p, reasoning: "none" }] } }),
  );
  configure(db, { ai });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(
      url,
      "https://api.platform.preferredai.jp/v1/chat/completions",
    );
    assert.deepEqual(JSON.parse(String(init.body)), {
      model,
      stream: false,
      messages: [{ role: "user", content: "The ferry" }],
      chat_template_kwargs: { target_lang: "ja" },
    });
    calls++;
    return Response.json({
      choices: [
        {
          finish_reason: calls === 1 ? "stop" : "length",
          message: { content: "フェリー" },
        },
      ],
    });
  });
  const request = { provider, articleId: a.id, revision: a.revision };
  const reply = await translate(db, request);
  assert.deepEqual(reply.paragraphs, ["フェリー"]);
  const refs = [
    {
      articleId: a.id,
      revision: a.revision,
      paragraph: 0,
      quote: a.paragraphs[0],
    },
  ];
  const run = () =>
    invoke(
      db,
      provider,
      { system: "", user: "" },
      refs,
      "TRANSLATE",
      undefined,
      model,
    );
  await assert.rejects(run(), /完了/);
  await assert.rejects(run(), /月間上限/);
  assert.equal(calls, 2);
});

test("PLaMo trial needs no paid budget and stops at the JST deadline without upgrading", async (t) => {
  const { db, article } = fixture(t);
  const a = await article();
  const model = "plamo-3.0-translate-trial";
  delete process.env.YOMU_OLLAMA_CLI;
  delete process.env.YOMU_LOCAL_OLLAMA_MODEL;
  process.env.PLAMO_API_KEY = "test";
  process.env.AI_MONTHLY_YEN = "0";
  process.env.AI_JOB_MAX_YEN = "0";
  let now = Date.parse("2027-01-31T23:59:59.999+09:00");
  t.mock.method(Date, "now", () => now);
  const catalog = modelCatalog(db);
  assert.deepEqual((await catalog.withModels(db.settings)).models?.plamo, [
    model,
  ]);
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      assert.equal(JSON.parse(String(init.body)).model, model);
      calls++;
      if (calls > 1)
        return new Response(null, {
          status: 429,
          headers: { "Retry-After": calls === 2 ? "6" : "invalid" },
        });
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: "フェリー" } }],
      });
    },
  );
  const run = (selected: string) =>
    invoke(
      db,
      "plamo",
      { system: "", user: "" },
      [
        {
          articleId: a.id,
          revision: a.revision,
          paragraph: 0,
          quote: a.paragraphs[0],
        },
      ],
      "TRANSLATE",
      undefined,
      selected,
    );
  await assert.rejects(run("plamo-3.0-translate"), /予算/);
  assert.deepEqual(JSON.parse(await run(model)), { 0: "フェリー" });
  assert.equal(db.one("SELECT COUNT(*) n FROM usage")?.n, 0);
  await assert.rejects(
    run(model),
    (error: unknown) =>
      error instanceof PlamoRateLimit && error.delayMs === 6000,
  );
  await assert.rejects(run(model), /利用できません/);
  now++;
  assert.deepEqual((await catalog.withModels(db.settings)).models?.plamo, []);
  await assert.rejects(run(model), /無料期間/);
  assert.equal(calls, 3);
});
