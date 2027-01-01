import assert from "node:assert/strict";
import test from "node:test";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";
import { ingest } from "../services/host/library.ts";
import { singleSource } from "../services/host/join-feed.ts";
import { fetchPage } from "../services/ai/web-tools.ts";
import { jinaReader } from "../services/host/reader.ts";
import type { Source } from "../packages/contracts/api.ts";

process.env.YOMU_MOCK = "1";
const url = "https://port.example.org/trip";
const shell = "<html><title>航路</title><main>Loading…</main></html>";
const article = [
  "# 航路",
  "冬のダイヤです。",
  "## 午前の便",
  "船は **7時** に出ます。",
  "![フェリー](/photo.jpg)",
  "```ts\nconst time = 7;\n```",
  "<script>not part of the article</script>",
  "当日は10分前にお越しください。",
].join("\n\n");
const source: Source = {
  id: "ferry",
  url: "https://port.example.org/rss",
  title: "港",
  folder: "",
  muted: false,
  blocked: false,
  status: "正常",
  render: false,
};
function html(
  raw = shell,
  final = url,
  status = 200,
  headers: Record<string, string> = {},
) {
  return { url: final, status, headers, bytes: Buffer.from(raw) };
}
function result(overrides: Record<string, unknown> = {}) {
  const data = {
    url,
    finalUrl: url,
    httpStatus: 200,
    content: article,
    title: "航路",
    ...overrides,
  };
  return html(
    JSON.stringify({ code: 200, data }),
    "https://r.jina.ai/" + url,
    200,
    { "content-type": "application/json" },
  );
}
function feed(db: Store) {
  db.put("sources", source);
  ingest(db, source, {
    title: source.title,
    items: [
      {
        guid: "one",
        title: "航路",
        url,
        paragraphs: ["冬のダイヤ…"],
        partial: true,
        tags: [],
        published: 1,
      },
    ],
  });
  return db.all("articles")[0];
}
test("Reader only receives a public URL after local extraction fails, and preserves structure on save and refresh", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const c = new Collector(db, async () => html());
  let calls = 0;
  c.readerApi = async (endpoint, headers, body) => {
    calls++;
    assert.equal(db.db.isTransaction, false);
    assert.equal(endpoint, "https://r.jina.ai/" + url);
    assert.equal(headers?.Accept, "application/json");
    assert.equal(body, undefined);
    return result();
  };
  const a = await c.later(
    { url: url + "?utm_source=discard#page", saveNote: "private" },
    "phone",
  );
  assert.deepEqual(a.paragraphs, [
    "冬のダイヤです。",
    "午前の便",
    "船は 7時 に出ます。",
    "const time = 7;",
    "当日は10分前にお越しください。",
  ]);
  assert.deepEqual(a.headings, { 1: 2 });
  assert.equal(a.codeBlocks?.[3], "ts");
  assert.equal(a.inserts?.[0]?.kind, "photo");
  assert.equal(a.image, "https://port.example.org/photo.jpg");
  assert.equal(a.inserts?.[0].before, 3);
  assert.equal(a.url, url);
  assert.equal(calls, 1);
  const refreshed = await c.refreshArticle({
    id: a.id,
    revision: a.revision,
    action: "extract",
  });
  assert.equal(refreshed.revision, a.revision);
  assert.equal(calls, 2);
});

test("a complete short post, a recognized site and a podcast never need Reader", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let calls = 0;
  for (const [i, raw] of [
    "<article><p>運休。</p></article>",
    '<html><div class="znc"><p>短文。</p></div></html>',
    '<html><audio src="/show.mp3"></audio></html>',
  ].entries()) {
    const href = i === 1 ? "https://zenn.dev/port/articles/trip" : url + i;
    const c = new Collector(db, async () => html(raw, href));
    c.readerApi = async () => {
      calls++;
      return result();
    };
    const saved = await c.later({ url: href }, "test");
    assert.ok(saved.paragraphs.length);
  }
  assert.equal(calls, 0);
});

test("expanding an RSS excerpt uses Reader once before AI and retains the pinned original revision", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const a = feed(db);
  const c = new Collector(db, async () =>
    html("<article>冬のダイヤです。続きを読む</article>"),
  );
  let calls = 0;
  c.readerApi = async () => {
    calls++;
    return result();
  };
  await c.later({ url }, "p");
  assert.equal(await c.expandNext(), true);
  assert.equal(await c.expandNext(), false);
  assert.equal(calls, 1);
  assert.equal(db.article(a.id).content, "full");
  assert.equal(
    db.article(a.id).paragraphs.at(-1),
    "当日は10分前にお越しください。",
  );
  assert.deepEqual(db.article(a.id, 1).paragraphs, a.paragraphs);
});

test("revocation during the origin fetch stops the outbound call, and revocation during Reader discards its response", async (t) => {
  for (const at of ["origin", "reader"]) {
    const db = new Store();
    t.after(() => db.db.close());
    const a = feed(db);
    let calls = 0;
    function revoke() {
      db.put("sources", { ...source, blocked: true });
    }
    const c = new Collector(db, async () => {
      if (at === "origin") revoke();
      return html();
    });
    c.readerApi = async () => {
      calls++;
      revoke();
      return result();
    };
    await c.later({ url }, "p");
    await c.expandNext();
    assert.equal(calls, at === "origin" ? 0 : 1);
    assert.equal(db.article(a.id).revision, 1);
    assert.deepEqual(db.article(a.id).paragraphs, a.paragraphs);
  }
});

test("Reader is not a retry for restricted pages, private links, robots denial or intake limits", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let calls = 0;
  const secret = url + "?session=private";
  for (const [requested, reply] of [
    [secret, html(shell, secret)],
    [secret, html()],
    [url, html(shell, secret)],
    [url, html(shell, url, 403)],
    [url, html(shell, url, 200, { "cache-control": "private" })],
    [url, html('<html><input type="password"></html>')],
    [url, html("<html><title>Just a moment</title></html>")],
    [url, html("<article>Subscribe to continue…</article>")],
    [url, html("<article>" + "x".repeat(20000) + "</article>")],
    [url, undefined],
  ] as const) {
    const isolated = new Store();
    t.after(() => isolated.db.close());
    const c = new Collector(isolated, async () => {
      if (!reply) throw Error("robots");
      return reply;
    });
    c.readerApi = async () => {
      calls++;
      return result();
    };
    await c.later({ url: requested }, "p").catch(() => undefined);
  }
  const read = jinaReader(
    db,
    () => true,
    async () => {
      calls++;
      return result();
    },
  );
  for (const u of [
    "https://127.0.0.1/x",
    "https://x.local/trip",
    "https://a:password@port.example.org/trip",
    "https://host.ts.net/trip",
    secret,
  ])
    await read(u);
  db.put("sources", {
    ...source,
    id: singleSource(new URL(url)),
    single: true,
    blocked: true,
  });
  await read(url);
  assert.equal(calls, 0);
});

test("Reader rejects a different target, a failed origin, empty, oversized, or shorter output, and keeps native excerpts on outages", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const native = "冬のダイヤです。続きを読む";
  for (const reply of [
    result({ url: url + "2" }),
    result({ finalUrl: url + "2" }),
    result({ httpStatus: 403 }),
    result({ content: "" }),
    result({ content: "短い。" }),
    result({ content: "長い記事".repeat(70000) }),
    result({ content: "x".repeat(20000) }),
    html("invalid"),
    html("", url, 429),
    undefined,
  ]) {
    const page = await fetchPage(
      url,
      async () => html("<article>" + native + "</article>"),
      jinaReader(
        db,
        () => true,
        async () => {
          if (!reply) throw Error("offline");
          return reply;
        },
      ),
    );
    assert.equal(page.content, native);
  }
  const page = await fetchPage(
    url,
    async () => html(),
    jinaReader(
      db,
      () => true,
      async () => result(),
    ),
  );
  assert.match(page.content, /10分前/);
  feed(db);
  db.put("sources", { ...source, blocked: true });
  let calls = 0;
  await assert.rejects(
    fetchPage(
      url,
      async () => html(),
      jinaReader(
        db,
        () => true,
        async () => {
          calls++;
          return result();
        },
      ),
    ),
  );
  assert.equal(calls, 0);
});

test("a temporary preview outage uses Threads metadata, never the rendered login prompt or reaction counts", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const c = new Collector(db, async () => assert.fail());
  const shared = "https://www.threads.com/share/abc_123";
  const finalUrl = "https://www.threads.com/@port/post/a_Bc";
  let status = 403,
    calls = 0;
  c.threadsApi = async () => html("", shared, status);
  c.readerApi = async (href) => {
    calls++;
    assert.equal(href, "https://r.jina.ai/" + shared);
    return result({
      url: shared,
      finalUrl,
      content: "Thread\n\n8.6K\n\nLog in to continue",
      metadata: {
        "og:site_name": "Threads",
        "og:title": "港 (@port) on Threads",
        "og:description": "出航します。",
        "og:image":
          "https://scontent.cdninstagram.com/trip.jpg?signature=unused",
      },
    });
  };
  await assert.rejects(c.later({ url: shared }, "p"));
  assert.equal(calls, 0);
  status = 503;
  const post = await c.later({ url: shared + "?xmt=discard" }, "p");
  assert.equal(calls, 1);
  assert.equal(post.url, finalUrl);
  assert.deepEqual(post.paragraphs, ["出航します。"]);
  assert.equal(post.title, "港 (@port)");
  assert.equal(post.inserts?.length, 1);
  assert.ok(!post.image?.includes("signature"));
});

test("a failed refresh never replaces a readable saved page with a truncated preview", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let text = "冬のダイヤをご案内します。明日からは朝7時出航です。";
  const c = new Collector(db, async () =>
    html("<article>" + text + "</article>"),
  );
  const saved = await c.later({ url }, "p");
  text = "冬のダイヤ…";
  c.readerApi = async () =>
    result({
      content:
        "An unrelated page with many menu items which must not replace the original text.",
    });
  await assert.rejects(
    c.refreshArticle({
      id: saved.id,
      revision: saved.revision,
      action: "extract",
    }),
    /元の本文/,
  );
  assert.deepEqual(db.article(saved.id).paragraphs, saved.paragraphs);
});
