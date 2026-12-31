import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { api } from "../services/host/api.ts";
import { issue, authorize } from "../services/host/auth.ts";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { apply } from "../services/host/library.ts";
import { migrateReading } from "../services/host/migrate-reading.ts";
import { listReading, readingArticle } from "../services/mcp/reading.ts";
import type { Message, Highlight } from "../packages/contracts/api.ts";

async function fixture(t: TestContext) {
  const db = new Store();
  t.after(() => db.db.close());
  let hour = 3;
  const collector = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<rss><channel><title>港</title><item><guid>ferry</guid><link>" +
        url +
        "/boat</link><title>出航</title><description>Departure at " +
        hour +
        "</description></item></channel></rss>",
    ),
  }));
  const source = await collector.subscribe({
    folder: "海",
    url: "https://example.org/port",
  });
  const [a] = db.all("articles");
  const token = issue(db, "reader", "mcp", ["articles"], "海").token;
  const user = authorize(db, token, "mcp");
  const mark: Highlight = {
    createdAt: db.now(),
    id: "h1",
    revision: a.revision,
    paragraph: 0,
    start: 0,
    quote: "午後3時",
    translation: "午後3時に出航",
    note: "帰り",
    tags: ["旅"],
  };
  const annotate = (value: Highlight | string) =>
    apply(db, "phone", [
      {
        id: crypto.randomUUID(),
        target: a.id,
        base: db.article(a.id).version,
        field: "annotation",
        value,
      },
    ]);
  return {
    db,
    source,
    collector,
    a,
    user,
    token,
    mark,
    annotate,
    update: async () => {
      hour++;
      await collector.refresh(source.id);
    },
  };
}

test("independent cursors page through highlights, keep the quoted edition, track edits, clears and deletes", async (t) => {
  const { db, a, user, mark, annotate, update } = await fixture(t);
  const other = authorize(
    db,
    issue(db, "second", "mcp", ["articles"]).token,
    "mcp",
  );
  const changes = (cursor?: string) =>
    listReading(db, user, { collection: "changes", cursor });
  const since = db.now();
  annotate(mark);
  annotate({ ...mark, id: "h2" });
  await update();
  const first = listReading(db, user, {
    collection: "highlights",
    limit: 1,
    since,
  });
  assert(first.more);
  const row = first.items[0];
  assert(row.kind === "highlight");
  assert.equal(row.original, "Departure at 3");
  assert.equal(row.mark.quote, "午後3時");
  assert.equal(row.revision, 1);
  assert.equal(db.article(a.id).revision, 2);
  assert(
    !listReading(db, user, { collection: "highlights", cursor: first.cursor })
      .more,
  );
  assert.throws(() => changes(first.cursor));
  const start = changes().cursor;
  db.put("articles", {
    ...db.article(a.id),
    memos: [{ id: "m", text: "private", kind: "note", createdAt: 1 }],
    played: 15,
  });
  assert.equal(changes(start).items.length, 0);
  annotate({ ...mark, note: "往復" });
  annotate("h2");
  const delta = changes(start);
  assert.deepEqual(
    delta.items.map((r) => r.kind),
    ["highlight", "deleted"],
  );
  assert.deepEqual(delta.items[1], {
    kind: "deleted",
    articleId: a.id,
    markId: "h2",
  });
  assert(!JSON.stringify(delta).includes("private"));
  assert.deepEqual(changes(start), delta);
  assert.deepEqual(changes(delta.cursor).items, []);
  assert.throws(() =>
    listReading(db, other, { collection: "changes", cursor: start }),
  );
  assert.equal(
    listReading(db, other, { collection: "highlights" }).items.length,
    1,
  );
  db.put("articles", {
    ...db.article(a.id),
    read: true,
    saved: true,
    level: "star",
  });
  for (const collection of [
    "read_articles",
    "saved_articles",
    "starred_articles",
  ])
    assert.equal(listReading(db, user, { collection }).items.length, 1);
  const last = changes().cursor;
  db.put("articles", {
    ...db.article(a.id),
    read: false,
    saved: false,
    level: "off",
  });
  assert.deepEqual(
    changes(last).items.map(
      (x) => x.kind === "article" && [x.read, x.saved, x.starred],
    ),
    [[false, false, false]],
  );
  assert.throws(
    () =>
      db.atomic(() => {
        annotate("h1");
        throw Error("rollback");
      }),
    /rollback/,
  );
  assert.equal(
    listReading(db, user, { collection: "highlights" }).items.length,
    1,
  );
});

test("scope checks cover clips, conversation history, article details, blocked sources and global agent turns", async (t) => {
  const { db, a, user, mark, annotate, source, collector } = await fixture(t);
  db.put("articles", {
    ...a,
    episode: { audio: "https://example.org/audio.mp3" },
  });
  annotate({ ...mark, seconds: 0 });
  const clips = listReading(db, user, { collection: "clips" });
  assert.equal(clips.items.length, 1);
  const full = authorize(
    db,
    issue(db, "all", "mcp", ["articles", "conversations"]).token,
    "mcp",
  );
  const plain = { ...full, scopes: ["articles"] };
  const hidden = await collector.subscribe({
    folder: "川",
    url: "https://example.org/river",
  });
  const b = db.all("articles").find((i) => i.sourceId === hidden.id)!;
  assert.throws(() => readingArticle(db, user, { id: b.id }));
  const m: Message = {
    id: "m",
    thread: "one",
    text: "質問",
    role: "user",
    provider: "mock",
    at: 1,
    citations: [
      { articleId: a.id, revision: 1, paragraph: 0, quote: "Departure" },
    ],
  };
  db.put("messages", m);
  db.put("messages", { ...m, id: "reply", role: "assistant", citations: [] });
  db.put("messages", {
    ...m,
    id: "agent",
    agent: { state: "answer", expires: 0, details: [] },
  });
  db.put("messages", { ...m, id: "pending", pending: true });
  db.put("messages", {
    ...m,
    id: "ok",
    thread: "two",
    citations: [{ ...m.citations[0], articleId: b.id }],
  });
  const req = { collection: "conversations" };
  assert.throws(() => listReading(db, plain, req));
  assert.throws(() => listReading(db, { ...user, scopes: full.scopes }, req));
  assert.equal(listReading(db, full, req).items.length, 3);
  db.put("sources", { ...source, blocked: true });
  assert.throws(() => readingArticle(db, full, { id: a.id }));
  assert.equal(listReading(db, user, { collection: "clips" }).items.length, 0);
  assert.throws(() =>
    listReading(db, user, { collection: "clips", cursor: clips.cursor }),
  );
  assert.deepEqual(
    listReading(db, full, req).items.map(
      (x) => x.kind === "message" && x.message.id,
    ),
    ["ok"],
  );
});

test("MCP and standalone CLI share the same read-only API and do not send memos", async (t) => {
  const { db, a, mark, annotate, collector, token } = await fixture(t);
  db.put("articles", {
    ...a,
    memos: [{ id: "m", text: "private", kind: "note", createdAt: 1 }],
  });
  annotate(mark);
  const server = api(db, collector).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = new URL(
    "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/mcp",
  );
  const cli = async (...args: string[]) =>
    (
      await promisify(execFile)(process.execPath, ["bin/yomu", ...args], {
        env: { YOMU_MCP_URL: url.href, YOMU_MCP_TOKEN: token },
      })
    ).stdout;
  const client = new Client({ name: "test", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    const names = (await client.listTools()).tools.map((i) => i.name);
    assert(
      names.includes("list_highlights") &&
        names.includes("list_changes") &&
        !names.includes("list_conversations") &&
        !names.includes("save_article"),
    );
    const r = await client.callTool({ name: "list_highlights", arguments: {} });
    const text = (r.content as { text: string }[])[0].text;
    const result = await cli("highlights", "list", "--json");
    assert.deepEqual(JSON.parse(text), JSON.parse(result));
    assert(!result.includes("private"));
    assert.equal(
      JSON.parse(
        await cli("highlights", "list", "--cursor", JSON.parse(result).cursor),
      ).items.length,
      0,
    );
    const page = await cli(
      "articles",
      "get",
      a.id,
      "--revision",
      "1",
      "--markdown",
    );
    assert.match(page, /Departure at 3/);
    assert(!page.includes("private"));
    await assert.rejects(cli("conversations", "list"), /403/);
    const resp = await fetch(new URL("/v1/reading", url), { method: "POST" });
    assert.equal(resp.status, 401);
    db.run("DELETE FROM devices");
    await assert.rejects(cli("changes"), /401/);
  } finally {
    await client.close();
    server.close();
  }
});

test("upgrade archives retired revisions and originals once, preserves other proposals and reindexes current marks", async (t) => {
  const { db, a, mark, annotate, user } = await fixture(t);
  annotate(mark);
  const body = JSON.stringify({
    id: "p",
    markdown: "旧ページ",
    citations: [{ articleId: a.id, revision: a.revision }],
  });
  db.db.exec(
    "DELETE FROM config WHERE key='readingIndex'; DELETE FROM reading_index; CREATE TABLE edits(id,version,body,at)",
  );
  db.run("INSERT INTO edits VALUES('p',1,?,0)", body);
  db.run("INSERT INTO library(kind,id,body) VALUES('pages','p',?)", body);
  db.run(
    "INSERT INTO library(kind,id,body) VALUES('proposals','q',?)",
    JSON.stringify({ id: "q", kind: "wiki" }),
  );
  db.run(
    "INSERT INTO library(kind,id,body) VALUES('proposals','keep',?)",
    JSON.stringify({ id: "keep", kind: "schedule" }),
  );
  db.run(
    "INSERT INTO config VALUES('settings',?)",
    JSON.stringify({ ai: { assignments: { wiki: "x", library: "ok" } } }),
  );
  db.run("INSERT INTO pending VALUES('agent:x',?,0)", db.seal("test"));
  db.run(
    "INSERT INTO pending VALUES('q',?,0)",
    JSON.stringify({ kind: "wiki" }),
  );
  migrateReading(db);
  migrateReading(db);
  assert.equal(
    db.open(db.one("SELECT action FROM pending WHERE id='agent:x'")!.action),
    "test",
  );
  assert(!db.one("SELECT action FROM pending WHERE id='q'"));
  assert.deepEqual(db.settings.ai?.assignments, { library: "ok" });
  assert.deepEqual(
    db.changes(0).proposals.map((p) => p.id),
    ["keep"],
  );
  assert.deepEqual(
    db
      .rows("SELECT kind FROM retired_documents ORDER BY kind")
      .map((r) => r.kind),
    ["edit", "pages", "proposals", "source"],
  );
  assert.deepEqual(db.article(a.id).highlights, [mark]);
  assert.equal(
    listReading(db, user, { collection: "highlights" }).items.length,
    1,
  );
});

test("a saved reason becomes one private memo and existing devices see the migration once", async (t) => {
  const { db, a, user } = await fixture(t);
  db.run(
    "UPDATE library SET body=json_set(body,'$.saveNote',?) WHERE id=? AND kind='articles'",
    "非公開の感想",
    a.id,
  );
  const cursor = db.changes(0).cursor;
  db.run("DELETE FROM config WHERE key='articleMemos'");
  migrateReading(db);
  const changed = db.changes(cursor);
  assert.equal(changed.articles.length, 1);
  const [memo] = changed.articles[0].memos!;
  assert.equal(memo.kind, "saved");
  assert.equal(memo.text, "非公開の感想");
  assert.ok(!("saveNote" in changed.articles[0]));
  migrateReading(db);
  assert.deepEqual(db.article(a.id).memos, [memo]);
  assert.equal(db.changes(changed.cursor).articles.length, 0);
  assert.ok(
    !JSON.stringify(listReading(db, user, { collection: "changes" })).includes(
      "非公開の感想",
    ),
  );
});
