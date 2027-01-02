import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Store } from "../services/host/store.ts";
import { api } from "../services/host/api.ts";
import { code, issue } from "../services/host/auth.ts";
import { Collector } from "../services/host/collector.ts";
import { translate } from "../services/ai/translate.ts";
import { ask, bridgeJob, completeJob } from "../services/ai/chat.ts";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { rss } from "../services/delivery/jobs.ts";
process.env.YOMU_MOCK = "1";
function fixture() {
  const db = new Store();
  let text = "港を出るのは午後3時";
  const collector = new Collector(db, async (url) => ({
    url,
    headers: {},
    status: 200,
    bytes: Buffer.from(
      "<rss><channel><title>港</title><item><guid>1</guid><title>" +
        new URL(url).pathname +
        "</title><description>" +
        text +
        "</description><link>/boat</link></item></channel></rss>",
    ),
  }));
  return {
    db,
    collector,
    update: () => {
      text = "午後4時に変更";
    },
  };
}
test("sync validates every field before applying a batch or returning a stale conflict", async (t) => {
  const { db, collector } = fixture();
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const { token } = issue(db, "phone", "device", []);
  const url =
    "http://127.0.0.1:" +
    (server.address() as AddressInfo).port +
    "/v1/operations";
  const send = (operations: unknown[]) =>
    fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ operations }),
    });
  const source = await collector.subscribe({ url: "https://example.org/feed" });
  const [a] = db.all("articles");
  const read = {
    id: "read",
    target: a.id,
    base: a.version,
    field: "read",
    value: true,
  };
  const move = {
    id: "move",
    target: source.id,
    base: 0,
    field: "folder",
    value: [" 船旅 ", "海", "船旅"],
  };
  for (const invalid of [
    { ...move, value: "船旅" },
    { ...move, base: 1 },
    { ...move, field: "unsubscribe", value: false },
    { ...read, field: "archive", value: false },
    { ...read, field: "tags", value: ["x".repeat(101)] },
    {
      ...read,
      field: "position",
      value: { revision: 1, paragraph: 0, offset: -1 },
    },
    { ...read, field: "annotation", value: "" },
    { ...read, field: "manual", value: "more" },
    { ...read, field: "feedback", value: "star" },
  ]) {
    assert.equal(
      (await send([read, { ...invalid, id: "invalid" }])).status,
      400,
    );
  }
  assert.equal((await send(Array(501).fill(read))).status, 400);
  assert.equal(db.article(a.id).version, a.version);
  assert.equal(db.one("SELECT count(*) n FROM operations").n, 0);
  for (let i = 0; i < 2; i++) {
    const result = await send([read, move]);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { conflicts: [] });
  }
  assert.equal(db.article(a.id).version, a.version + 1);
  const saved = db.get("sources", source.id)!;
  assert.deepEqual([saved.folder, ...saved.extraFolders!], ["船旅", "海"]);
  // Explicit unread wins. Only a valid stale read may enter the conflict queue.
  const unread = { ...read, id: "unread", value: false };
  assert.deepEqual(await (await send([unread])).json(), { conflicts: [] });
  const stale = { ...read, id: "stale" };
  assert.equal((await send([{ ...stale, value: "true" }])).status, 400);
  assert.deepEqual(await (await send([stale])).json(), { conflicts: [stale] });
  assert.equal(db.article(a.id).read, false);
});

test("owner pairing, revocation, cookie boundary, old paragraph, secret RSS", async (t) => {
  const { db, collector, update } = fixture();
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const base =
    "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/v1/";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const request = (path: string, body?: unknown) =>
    fetch(base + path, {
      method: body ? "POST" : "GET",
      headers,
      body: JSON.stringify(body),
    });
  const call = async (path: string, body?: unknown) => {
    const r = await request(path, body);
    const data: any = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data));
    return data;
  };
  assert.equal((await request("changes")).status, 401);
  const creds = { ...code(db), name: "Mac" };
  const auth = await call("pair", {
    ...creds,
    code: creds.code.toLowerCase().match(/.{4}/gu)!.join(" - "),
  });
  assert.equal((await request("pair", creds)).status, 401);
  headers.Authorization = "Bearer " + auth.token;
  const s = await call("subscribe", { url: "https://example.org/feed" });
  const {
    articles: [a],
    cursor,
  } = await call("changes");
  assert.equal((await call("search?q=午後")).articles.length, 1);
  assert.equal((await call("changes?after=" + cursor)).articles.length, 0);
  const agent = { provider: "mock", question: "未読の記事を探して" };
  for (const options of [{ web: true }, { web: false }, {}]) {
    const response = await call("agent", { ...agent, ...options });
    assert.deepEqual(response.agent.items, [a.id]);
    assert.equal(response.web, undefined);
  }
  assert.equal(
    (await request("agent", { ...agent, web: "false" })).status,
    400,
  );
  const chat = {
    question: "何時",
    selection: "午後3時",
    provider: "mock",
    articleIds: [a.id],
  };
  const translation = await call("translate", {
    articleId: a.id,
    revision: a.revision,
    provider: "mock",
  });
  assert.equal(translation.paragraphs[0], "確認訳　" + a.paragraphs[0]);
  const msg = await call("chat", chat);
  assert.equal(msg.citations[0].quote, "午後3時");
  update();
  await call("refresh", { id: s.id });
  assert.equal(
    (await call("articles/" + a.id + "?revision=1")).paragraphs[0],
    "港を出るのは午後3時",
  );
  const feed = (await call("rss", { query: "変更" })).path;
  assert.match(await (await fetch(base.slice(0, -4) + feed)).text(), /変更/);
  const pairing = await call("code", {});
  await call("logout", {});
  assert.equal((await request("changes")).status, 401);
  assert.equal((await fetch(base.slice(0, -4) + feed)).status, 404);
  delete headers.Authorization;
  headers.origin = "http://localhost:3000";
  headers["X-Yomu"] = "1";
  const web = await request("pair", { ...pairing, web: true, name: "web" });
  headers.cookie = web.headers.get("set-cookie")!.split(";")[0];
  assert.ok(!("token" in ((await web.json()) as object)));
  delete headers["X-Yomu"];
  assert.equal((await request("code", {})).status, 403);
  headers.origin = "https://evil.example";
  assert.equal((await request("changes")).status, 403);
});
test("MCP SDK HTTP and stdio enforce scope, cannot approve or send, revocation", async (t) => {
  const { db, collector } = fixture();
  for (const folder of ["allowed", "secret"])
    await collector.subscribe({ folder, url: "https://example.org/" + folder });
  const allowed = db.find("allowed")[0];
  db.put("articles", {
    ...allowed,
    memos: [{ id: "m", text: "PRIVATE-MEMO", kind: "note", createdAt: 1 }],
  });
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const url = new URL(
    "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/mcp",
  );
  for (const mode of ["http", "stdio"]) {
    const { token, deviceId } = issue(
      db,
      "reader",
      "mcp",
      ["articles", "write", "propose"],
      "allowed",
    );
    const transport =
      mode === "http"
        ? new StreamableHTTPClientTransport(url, {
            requestInit: { headers: { Authorization: "Bearer " + token } },
          })
        : new StdioClientTransport({
            command: process.execPath,
            args: ["services/mcp/stdio.ts"],
            env: { YOMU_MCP_TOKEN: token, YOMU_MCP_URL: url.href },
          });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(transport);
    try {
      const list = (await client.listTools()).tools.map((t) => t.name);
      assert.ok(
        list.includes("get_article") &&
          !list.includes("preview_issue") &&
          !list.includes("approve") &&
          !list.includes("subscribe"),
      );
      const search = await client.callTool({
        name: "search_articles",
        arguments: { query: "" },
      });
      assert.match(JSON.stringify(search.content), /allowed/);
      assert.doesNotMatch(
        JSON.stringify(search.content),
        /secret|PRIVATE-MEMO/,
      );
      const detail = await client.callTool({
        name: "get_article",
        arguments: { id: allowed.id },
      });
      assert.match(JSON.stringify(detail.content), /allowed/);
      assert.doesNotMatch(JSON.stringify(detail.content), /PRIVATE-MEMO/);
      const hidden = db.find("secret")[0];
      assert.ok(
        (
          await client.callTool({
            name: "get_article",
            arguments: { id: hidden.id },
          })
        ).isError,
      );
      assert.ok(
        (
          await client.callTool({
            name: "propose_feedback",
            arguments: {
              id: db.find("allowed")[0].id,
              value: "less",
              approved: true,
            },
          })
        ).isError,
      );
      db.run("DELETE FROM devices WHERE id=?", deviceId);
      await assert.rejects(client.listTools());
    } finally {
      await client.close();
    }
  }
});
test("no provider fallback or uncontrolled outbound context, invalid citation rejected", async () => {
  const { db, collector } = fixture();
  const s = await collector.subscribe({ url: "https://example.org/one" });
  const req = {
    provider: "mock",
    question: "時刻",
    articleIds: [db.all("articles")[0].id],
  };
  await assert.rejects(
    ask(db, req, "CHAT", async () => '{"text":"根拠","citations":[99]}'),
  );
  db.put("sources", { ...s, blocked: true });
  let calls = 0;
  await assert.rejects(
    ask(db, req, "CHAT", async () => {
      calls++;
      return "";
    }),
  );
  assert.equal(calls, 0);
});

test("offline worker holds a prompt, one bridge claims it and citations are pinned", async () => {
  const { db, collector } = fixture();
  await collector.subscribe({ url: "https://example.org/one" });
  process.env.YOMU_BRIDGE_PROVIDERS = "chatgpt,ollama";
  try {
    const waiting = ask(db, {
      provider: "chatgpt",
      question: "何時ですか",
      articleIds: [db.all("articles")[0].id],
    });
    assert.deepEqual(bridgeJob(db, "ollama"), {});
    const pending = db.all("messages").find((m) => m.pending)!;
    assert.ok(pending);
    assert.match(pending.text, /AI の応答/);
    const job = bridgeJob(db, "chatgpt");
    assert.equal(job.id, pending.id);
    assert.deepEqual(bridgeJob(db, "chatgpt"), {});
    const raw = JSON.stringify({ text: "午後3時", citations: [1] });
    completeJob(db, "chatgpt", pending.id, raw);
    assert.throws(() => completeJob(db, "chatgpt", pending.id, raw));
    assert.equal((await waiting).text, "午後3時");
    assert.equal(db.all("messages").length, 2);
  } finally {
    delete process.env.YOMU_BRIDGE_PROVIDERS;
  }
});
test("AI monthly cap is checked before the first byte leaves the host", async () => {
  const { db, collector } = fixture();
  await collector.subscribe({ url: "https://example.org/one" });
  const env = process.env;
  const original = globalThis.fetch;
  let calls = 0;
  try {
    process.env = {
      ...env,
      FIREWORKS_MODEL: "fixture",
      FIREWORKS_API_KEY: "test",
      AI_JOB_MAX_YEN: "10",
      AI_MONTHLY_YEN: "10",
    };
    globalThis.fetch = async () => {
      calls++;
      return Response.json({
        choices: [
          { message: { content: '{"text":"午後3時","citations":[1]}' } },
        ],
      });
    };
    const req = {
      provider: "fireworks",
      question: "出航時刻",
      articleIds: [db.all("articles")[0].id],
    };
    await ask(db, req);
    await assert.rejects(ask(db, req), /上限/);
    assert.equal(calls, 1);
  } finally {
    process.env = env;
    globalThis.fetch = original;
  }
});

test("translation batches paragraphs, coalesces requests and rechecks permissions", async () => {
  const { db, collector } = fixture();
  const source = await collector.subscribe({ url: "https://example.org/one" });
  const [article] = db.all("articles");
  db.put("articles", {
    ...article,
    paragraphs: ["One", "Two", "Three", "x".repeat(4000)],
  });
  const input = {
    provider: "mock",
    articleId: article.id,
    revision: article.revision,
  };
  let calls = 0;
  const invoke = async () => {
    calls++;
    return JSON.stringify({ 2: "三", 0: "一", 1: "二" });
  };
  const [a, b] = await Promise.all([
    translate(db, input, invoke),
    translate(db, input, invoke),
  ]);
  assert.deepEqual(a, { start: 0, paragraphs: ["一", "二", "三"], next: 3 });
  assert.deepEqual(a, b);
  assert.equal(calls, 1);
  assert.equal(db.all("messages").length, 0);
  const page = await translate(db, { ...input, limit: 2 }, async () =>
    JSON.stringify({ 0: "一", 1: "二" }),
  );
  assert.deepEqual(page, { start: 0, paragraphs: ["一", "二"], next: 2 });
  await assert.rejects(translate(db, { ...input, limit: 0 }, invoke));
  await assert.rejects(translate(db, { ...input, limit: 81 }, invoke));
  const single = { ...input, start: 1, single: true };
  await assert.rejects(
    translate(db, single, async () => '{"0":"誤り"}'),
    /段落/,
  );
  assert.deepEqual(
    (await translate(db, single, async () => '{"1":"二"}')).paragraphs,
    ["二"],
  );
  await assert.rejects(
    translate(db, { ...input, start: 3 }, async () => {
      db.put("sources", { ...source, blocked: true });
      return '{"3":"訳"}';
    }),
    /送信/,
  );
  await assert.rejects(translate(db, input, invoke), /送信/);
  assert.equal(calls, 1);
});

test("OPML validates distinct feeds before fetching and stops at the aggregate article budget", async (t) => {
  const db = new Store();
  let requests = 0;
  const collector = new Collector(db, async (url) => {
    requests++;
    return {
      url,
      status: 200,
      headers: {},
      bytes: Buffer.from(
        JSON.stringify({
          version: "https://jsonfeed.org/version/1.1",
          title: "news",
          items: Array.from({ length: 500 }, (_, i) => ({
            id: String(i),
            title: "news " + i,
            content_text: "text",
          })),
        }),
      ),
    };
  });
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const { token } = issue(db, "phone", "device");
  const post = (n: number) =>
    fetch(
      "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/v1/opml",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          xml:
            "<opml><body>" +
            Array.from(
              { length: n },
              (_, i) =>
                '<outline xmlUrl="https://example.org/feed/' + i + '"/>',
            ).join("") +
            "</body></opml>",
        }),
      },
    );
  assert.equal((await post(51)).status, 413);
  assert.equal(requests, 0);
  assert.deepEqual(await (await post(3)).json(), { count: 2, failed: 1 });
  assert.equal(requests, 2);
  assert.equal(db.one("SELECT count(*) n FROM headlines").n, 1000);
});

test("MCP get_issue exposes briefing topics only for complete in-scope owner refs", async (t) => {
  const { db, collector } = fixture();
  await collector.subscribe({ folder: "", url: "https://example.org/unfiled" });
  await collector.subscribe({
    folder: "secret",
    url: "https://example.org/hidden",
  });
  const a = db.find("unfiled")[0];
  const hidden = db.find("hidden")[0];
  db.put("issues", {
    id: "briefing",
    at: db.now(),
    title: "朝のブリーフィング",
    summary: "private summary",
    generated: true,
    topics: [
      {
        kind: "lead",
        title: "private topic",
        summary: "private topic summary",
        articleIds: [a.id, hidden.id],
      },
    ],
    items: [
      { articleId: a.id, revision: a.revision, title: a.title },
      { articleId: hidden.id, revision: hidden.revision, title: hidden.title },
    ],
  });
  db.put("issues", {
    id: "partial",
    at: db.now(),
    title: "朝のブリーフィング",
    summary: "partial private summary",
    generated: true,
    topics: [
      {
        kind: "update",
        title: "partial private topic",
        summary: "partial private topic summary",
        articleIds: [a.id],
      },
    ],
    items: [
      { articleId: a.id, revision: a.revision, title: a.title },
      { articleId: "missing", revision: 1, title: "missing" },
    ],
  });
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const url = new URL(
    "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/mcp",
  );
  for (const folder of ["", undefined]) {
    const { token } = issue(db, "reader", "mcp", ["articles"], folder);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    try {
      const call = async (id: string) => {
        const result: any = await client.callTool({
          name: "get_issue",
          arguments: { id },
        });
        assert.ok(!result.isError);
        return JSON.parse(result.content[0].text);
      };
      const briefing = await call("briefing");
      assert.match(JSON.stringify(briefing.items), /unfiled/);
      if (folder === "") {
        assert.doesNotMatch(JSON.stringify(briefing.items), /hidden/);
        assert.equal(briefing.title, "朝のブリーフィング");
        assert.equal(briefing.summary, "");
        assert.equal(briefing.generated, false);
        assert.deepEqual(briefing.topics, []);
        assert.equal(briefing.items.length, 1);
        assert.doesNotMatch(JSON.stringify(briefing), /private|missing/);
      } else {
        assert.match(JSON.stringify(briefing.items), /hidden/);
        assert.equal(briefing.title, "朝のブリーフィング");
        assert.equal(briefing.summary, "private summary");
        assert.equal(briefing.generated, true);
        assert.equal(briefing.topics.length, 1);
        assert.equal(briefing.topics[0].title, "private topic");
        assert.equal(briefing.items.length, 2);
        assert.doesNotMatch(JSON.stringify(briefing), /missing/);
      }
      const partial = await call("partial");
      assert.equal(partial.summary, "");
      assert.equal(partial.generated, false);
      assert.deepEqual(partial.topics, []);
      assert.equal(partial.items.length, 1);
      assert.match(JSON.stringify(partial.items), /unfiled/);
      assert.doesNotMatch(JSON.stringify(partial), /partial private|missing/);
    } finally {
      await client.close();
    }
  }
});

test("single daily briefing accepts one time or off and rejects multiple times", async (t) => {
  const { db, collector } = fixture();
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const { token } = issue(db, "phone", "device", []);
  const put = (times: string[]) =>
    fetch(
      "http://127.0.0.1:" +
        (server.address() as AddressInfo).port +
        "/v1/settings",
      {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ times }),
      },
    );
  assert.equal((await put(["07:30", "12:15"])).status, 400);
  assert.equal((await put(["07:30", "12:15", "18:30"])).status, 400);
  const one = await put(["08:00"]);
  assert.equal(one.status, 200);
  assert.deepEqual((await one.json()).times, ["08:00"]);
  const off = await put([]);
  assert.equal(off.status, 200);
  assert.deepEqual((await off.json()).times, []);
});

test("inline photos are authenticated, revision-bound and resolved only from stored media", async (t) => {
  const db = new Store();
  let asset = "boat";
  const origins: string[] = [];
  const collector = new Collector(db, async (url) => {
    const isPhoto = url.endsWith(".jpg");
    if (isPhoto) origins.push(url);
    return {
      url,
      status: 200,
      headers: { "content-type": isPhoto ? "image/jpeg" : "text/html" },
      bytes: Buffer.from(
        isPhoto
          ? asset
          : `<html><article><h1>Port</h1><p>Arrival.</p>
        <p><a href="/${asset}.jpg">Boat</a></p><details><summary>Notes</summary><p>More.</p></details></article></html>`,
      ),
    };
  });
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const a = await collector.later({ url: "https://example.org/port" }, "phone");
  assert.equal(a.inserts?.length, 2);
  asset = "ferry";
  await collector.refreshArticle({
    id: a.id,
    revision: a.revision,
    action: "extract",
  });
  const { token } = issue(db, "phone", "device", []);
  const base =
    "http://127.0.0.1:" +
    (server.address() as AddressInfo).port +
    "/v1/media/inline/";
  const get = (part: string, auth = true) =>
    fetch(base + part + "/" + a.id, {
      headers: auth ? { Authorization: "Bearer " + token } : {},
    });
  assert.equal((await get("1/0", false)).ok, false);
  assert.equal((await get("1/1")).status, 404);
  assert.equal((await get("2/3")).status, 404);
  assert.deepEqual(origins, []);
  assert.equal((await get("1/0")).status, 200);
  assert.equal((await get("2/0")).status, 200);
  assert.deepEqual(origins, [
    "https://example.org/boat.jpg",
    "https://example.org/ferry.jpg",
  ]);
});
