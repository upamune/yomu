import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { get } from "node:http";
import { api } from "../services/host/api.ts";
import { Store } from "../services/host/store.ts";
import { localCompletion } from "../services/ai/ollama.ts";
import { ask, enabled } from "../services/ai/chat.ts";
import { Collector } from "../services/host/collector.ts";

test("check Ollama aliases before disclosing article text and refuse cloud or embedding models", async (t) => {
  const requests: string[] = [];
  let info: unknown = {};
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    assert.equal(url, "http://127.0.0.1:11434/api/show");
    requests.push(String(init.body));
    return Response.json(info);
  });
  const run = (model: string) =>
    localCompletion(model, { system: "", user: "private article" });
  await assert.rejects(run("test:cloud"));
  assert.equal(requests.length, 0);
  const local = { details: { format: "gguf" }, capabilities: ["completion"] };
  for (info of [
    { ...local, remote_host: "https://example.org" },
    { ...local, remote_model: "hosted" },
    { ...local, capabilities: ["embedding"] },
    {},
  ]) {
    await assert.rejects(run("alias"));
  }
  assert.equal(requests.length, 4);
  assert.ok(requests.every((body) => !body.includes("private article")));
});

test("local answers check permissions, avoid bridge queue and accept only grounded citations", async (t) => {
  process.env.YOMU_LOCAL_OLLAMA_MODEL = "fixture";
  const db = new Store();
  t.after(() => {
    delete process.env.YOMU_LOCAL_OLLAMA_MODEL;
    db.db.close();
  });
  assert.ok(enabled(db).includes("ollama"));
  const a = await new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from("<html><article><p>朝の便です。</p></article></html>"),
  })).later({ url: "https://example.org/ferry" }, "test");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(db.db.isTransaction, false);
    if (url === "http://127.0.0.1:11434/api/show")
      return Response.json({
        details: { format: "gguf" },
        capabilities: ["completion"],
      });
    assert.equal(url, "http://127.0.0.1:11434/api/chat");
    const payload = JSON.parse(String(init.body));
    assert.equal(payload.model, "fixture");
    assert.equal(payload.format.properties.citations.items.maximum, 1);
    return Response.json({
      message: {
        content: JSON.stringify({ text: "朝です。", citations: [1] }),
      },
    });
  });
  const q = { provider: "ollama", question: "いつ？", articleIds: [a.id] };
  const answer = await ask(db, q);
  assert.equal(answer.citations[0].quote, "朝の便です。");
  assert.equal(db.rows("select id from ai_jobs").length, 0);
  db.put("sources", { ...db.get("sources", a.sourceId)!, blocked: true });
  await assert.rejects(ask(db, q), /AI に送信できません/);
  assert.equal(calls, 2);
});

test("local shell guards the canonical host, origin and API even for GET requests", async (t) => {
  const db = new Store();
  process.env.YOMU_LOCAL_WEB = "1";
  const server = api(db, undefined, (_req, res) => {
    res.end("shell");
  }).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    db.db.close();
    delete process.env.YOMU_ORIGIN;
    delete process.env.YOMU_LOCAL_WEB;
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = (process.env.YOMU_ORIGIN = "http://127.0.0.1:" + address.port);
  const res = await fetch(base + "/");
  assert.equal(await res.text(), "shell");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal((await fetch(base + "/v1/changes")).status, 401);
  assert.equal(
    (await fetch(base + "/", { headers: { origin: "http://localhost:3000" } }))
      .status,
    403,
  );
  const [bad] = await once(
    get(base + "/health", { headers: { host: "other.invalid" } }),
    "response",
  );
  bad.resume();
  assert.equal(bad.statusCode, 403);
});
