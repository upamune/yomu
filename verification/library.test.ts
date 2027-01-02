import test from "node:test";
import assert from "node:assert/strict";
import { highlightCode } from "../services/host/syntax.ts";
import type { Entry } from "../services/host/parse.ts";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import {
  articleText,
  inspect,
  parseFeed,
  opml,
  parseOPML,
} from "../services/host/parse.ts";
import { apply } from "../services/host/library.ts";
import { publicAddress, validateURL } from "../services/host/net.ts";
import { render } from "../services/render/browser.ts";
const url = "https://example.org/feed";
export function response(
  body: string,
  status = 200,
  headers: Record<string, string> = {},
) {
  return { url, status, headers, bytes: Buffer.from(body) };
}
export const feed = (title = "雪の旅", path = "/1") =>
  '<rss version="2.0"><channel><title>紀行</title><item><guid>1</guid><link>' +
  path +
  "</link><title>" +
  title +
  "</title><description><![CDATA[<p>こんばんは</p><script>bad()</script>]]></description><category>旅</category></item></channel></rss>";
test("RSS, RDF, Atom, JSON, OPML and malformed input", () => {
  const rdf =
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><channel><title>A</title></channel><item><title>1</title><link>/1</link></item></rdf:RDF>';
  const atom =
    '<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><link href="/1"/><title>1</title></entry></feed>';
  for (const text of [
    feed(),
    rdf,
    atom,
    JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "A",
      items: [{ id: "a", url: "/1", title: "1" }],
    }),
  ])
    assert.equal(parseFeed(text, url).items[0].url, "https://example.org/1");
  assert.deepEqual(parseFeed(feed(), url).items[0].paragraphs, ["こんばんは"]);
  for (const xml of [
    "<!DOCTYPE rss>" + feed(),
    "<feed><entry></feed>",
    feed().replace("旅", "&no;"),
  ])
    assert.throws(() => parseFeed(xml, url));
  const s = { title: "A & B", folder: "私/旅", url };
  assert.deepEqual([...parseOPML(opml([s, s]))], [[url, [s.folder]]]);
});
test("feed HTML preserves paragraph breaks, entities and the first article image", () => {
  const raw = JSON.stringify({
    version: "https://jsonfeed.org/version/1.1",
    title: "Ferries",
    items: [
      {
        id: "1",
        url: "/1",
        title: "時刻表",
        content_html:
          '<div>A &amp; B<br>始発</div><form>案内<img src="discard.jpg"></form><p>次の便</p><img src="/pier.jpg">',
      },
    ],
  });
  const item = parseFeed(raw, url).items[0];
  assert.deepEqual(item.paragraphs, ["A & B", "始発", "次の便"]);
  assert.equal(item.image, "https://example.org/pier.jpg");
});
test("article text keeps the visible heading and does not duplicate nested list items", () => {
  const result = articleText(
    `<title>サイト</title><meta property="og:title" content="概要">
    <meta property="og:image" content="/sea.jpg"><main><p>目次</p>
    <article><nav><p>戻る</p></nav><h1>船の <em>旅</em></h1>
    <section hidden><p>非表示</p></section><p>朝</p><ul><li><p>7:15</p></li></ul>
    <footer><p>案内</p></footer></article></main>`,
    url,
  );
  assert.deepEqual(result, {
    title: "船の 旅",
    paragraphs: ["朝", "7:15"],
    image: "https://example.org/sea.jpg",
  });
});
test("discovery keeps feed metadata, structured items and a stable path for a repeated link", () => {
  const page = inspect(
    `<title>船便</title><link rel="alternate" type="application/rss+xml" href="/rss">
  <script type="application/ld+json">{"itemListElement":[{"url":"/north","name":"北"}]}</script>
  <main><article class="row first"><time datetime="2026-10-01"></time><img src="port.jpg">
  <a href="/north">再掲</a><a href="/south">南 <b>航路</b></a><a href="/south">再掲</a>
  </article></main>`,
    url,
  );
  assert.deepEqual(page.feeds, [
    { title: "船便", url: "https://example.org/rss" },
  ]);
  assert.deepEqual(
    page.links.map((item) => item.title),
    ["北", "南 航路"],
  );
  assert.deepEqual(page.links[1], {
    title: "南 航路",
    url: "https://example.org/south",
    image: "https://example.org/port.jpg",
    published: Date.parse("2026-10-01"),
    path: ["html.", "body.", "main.", "article.row", "a."],
  });
});
test("conditional poll, retry, conflict, version pinning, offline replay and explicit unread", async () => {
  const db = new Store();
  let next = response(feed(), 200, { etag: "A" });
  const c = new Collector(db, async (_, options) => {
    if (next.status === 304) {
      assert(options && "headers" in options);
      assert.equal(options.headers?.["if-none-match"], "A");
    }
    return next;
  });
  const s = await c.subscribe({ url });
  const a = db.find("雪")[0];
  const edit = {
    id: "1",
    target: a.id,
    base: 1,
    field: "read",
    value: true,
  } as const;
  apply(db, "phone", [edit, edit]);
  next = response("", 304);
  assert.equal((await c.refresh(s.id)).count, 0);
  next = response(feed("雪の旅・続"));
  await c.refresh(s.id);
  await c.refresh(s.id);
  assert.equal(db.article(a.id).revision, 2);
  assert.equal(db.article(a.id, 1).title, "雪の旅");
  assert.equal(db.article(a.id).read, true);
  apply(db, "mac", [{ ...edit, value: false }]);
  assert.equal(apply(db, "web", [edit]).conflicts.length, 1);
  assert.equal(db.article(a.id).read, false);
  next = response("broken");
  await assert.rejects(c.refresh(s.id));
  next = response(feed("別記事", "/2"));
  await assert.rejects(c.refresh(s.id));
  assert.equal(db.get("sources", s.id)?.status, "要確認");
  assert.equal(db.all("articles").length, 1);
  assert.equal(db.article(a.id).revision, 2);
});
test("browser and DNS policy", async (t) => {
  for (const ip of [
    "::1",
    "127.0.0.1",
    "10.1.0.7",
    "169.254.169.254",
    "100.64.0.1",
    "::ffff:192.168.1.1",
  ])
    assert.equal(publicAddress(ip), false);
  for (const u of [
    "file:///etc/passwd",
    "https://u:p@example.com",
    "https://example.org:8080",
  ])
    assert.throws(() => validateURL(u));
  if (!process.env.TEST_BROWSER) return t.skip("TEST_BROWSER=1");
  const raw =
    '<html><body><script>document.body.innerHTML=[1,2,3].map(i=>\x60<article><a href="/${i}">記事${i}</a></article>\x60).join("")</script></body></html>';
  const db = new Store();
  let broken = false;
  const c = new Collector(
    db,
    async () => response(broken ? "<html>changed</html>" : raw),
    async (url, html) =>
      render(url, html, async () => {
        throw Error();
      }),
  );
  const { links } = await c.discover(url, true);
  assert.equal(links.length, 3);
  const s = await c.subscribe({
    url,
    render: true,
    examples: links.slice(0, 2).map((l) => l.url),
  });
  await c.refresh(s.id);
  assert.equal(db.all("articles").length, 3);
  broken = true;
  await assert.rejects(c.refresh(s.id));
  assert.equal(db.get("sources", s.id)?.status, "要確認");
});

test("resubscription restores polling without duplicating articles or exposing private query", async () => {
  const db = new Store();
  const collector = new Collector(db, async () => response(feed()));
  const secret = url + "?key=hidden-token";
  const source = await collector.subscribe({ url: secret });
  assert.equal(source.blocked, true);
  assert.doesNotMatch(JSON.stringify(db.changes(0)), /hidden-token/);
  assert.ok(!db.one("SELECT url FROM polls")?.url.includes("hidden-token"));
  apply(db, "phone", [
    {
      id: "stop",
      target: source.id,
      field: "unsubscribe",
      base: 0,
      value: true,
    },
  ]);
  await collector.subscribe({ url: secret });
  assert.equal((await collector.refresh(source.id)).count, 0);
  assert.equal(db.all("articles").length, 1);
});
test("late collector cannot overwrite a new lease, HTTP 429 honors Retry-After", async () => {
  const db = new Store();
  let now = db.now();
  db.now = () => now;
  const c = new Collector(db, async () => response(feed()));
  const source = await c.subscribe({ url });
  const stale = Promise.withResolvers<ReturnType<typeof response>>();
  c.fetch = async () => stale.promise;
  const slow = c.refresh(source.id);
  now += 250000;
  c.fetch = async () => response(feed("最新"));
  await c.refresh(source.id);
  stale.resolve(response(feed("古い応答")));
  await assert.rejects(slow);
  assert.equal(db.all("articles")[0].title, "最新");
  c.fetch = async () => response("", 429, { "retry-after": "7200" });
  await assert.rejects(c.refresh(source.id));
  assert.ok(db.one("SELECT due FROM polls")!.due >= now + 7200000);
});

import { Captures, expireBodies, monitor } from "../services/host/retention.ts";
test("bounded encrypted capture cache excludes private subscriptions and expires in seven days", async () => {
  const db = new Store();
  let now = Date.now();
  db.now = () => now;
  const c = new Collector(db, async () => response(feed()));
  const captures = (c.captures = new Captures(db));
  const pub = await c.subscribe({ url });
  const privateSource = await c.subscribe({ url: url + "?token=private" });
  assert.equal(captures.last(privateSource.id), undefined);
  assert.equal(captures.last(pub.id)?.toString(), feed());
  const stored = captures.cache.prepare("select * from captures").get()!;
  assert.equal(String(stored.sealed).includes("こんばんは"), false);
  captures.maxBytes = Number(stored.size);
  captures.record("new", Buffer.from("test"));
  assert.equal(captures.last(pub.id), undefined);
  assert.equal(captures.last("new")?.toString(), "test");
  now += 7 * 86400000;
  captures.trim();
  assert.equal(
    captures.cache.prepare("select * from captures").get(),
    undefined,
  );
  assert.ok(monitor(db).availableBytes > 0);
  captures.cache.close();
});
test("expire ordinary text and its index without losing citations, saves, or deduplication", async () => {
  const db = new Store();
  let now = Date.now();
  db.now = () => now;
  let title = "雪の旅";
  const c = new Collector(db, async () => response(feed(title)));
  const s = await c.subscribe({ url });
  const a = db.all("articles")[0];
  const citation = {
    articleId: a.id,
    revision: 1,
    paragraph: 0,
    quote: "こんばんは",
  };
  db.put("messages", {id:"msg",thread:"t",provider:"mock",role:"user",text:"出航",citations:[citation],at:now});
  title = "改版";
  await c.refresh(s.id);
  const saved = await c.subscribe({ url: "https://example.org/other" });
  const b = db.all("articles").find((item) => item.sourceId === saved.id)!;
  apply(db, "phone", [
    { id: "save", field: "saved", base: b.version, target: b.id, value: true },
  ]);
  const cursor = db.changes(0).cursor;
  now += 89 * 86400000;
  assert.equal(expireBodies(db), 0);
  now += 86400000;
  assert.equal(expireBodies(db), 1);
  assert.equal(expireBodies(db), 0);
  assert.deepEqual(db.changes(cursor).articles[0].paragraphs, []);
  assert.deepEqual(db.article(a.id, 1).paragraphs, ["こんばんは"]);
  assert.deepEqual(
    db.find("こんばんは").map((x) => x.id),
    [b.id],
  );
  assert.equal((await c.refresh(s.id)).count, 0);
  assert.equal(db.article(a.id).revision, 2);
  assert.equal(db.article(b.id).duplicateOf, a.id);
  assert.equal(db.rows("SELECT id FROM events WHERE kind='new'").length, 1);
});
test("one subscription can belong to multiple folders across search, sync, OPML and offline removal", async () => {
  const db = new Store();
  const collector = new Collector(db, async () => response(feed()));
  const s = await collector.subscribe({ url, folder: "旅/鉄道" });
  const operation = {
    id: "folders",
    target: s.id,
    base: 0,
    field: "folder",
    value: ["旅/鉄道", "北海道", "北海道"],
  } as const;
  apply(db, "phone", [{ ...operation, value: [...operation.value] }]);
  assert.equal(db.find("雪", "北海道").length, 1);
  assert.equal(db.find("雪", "旅/鉄道").length, 1);
  assert.equal(db.find("雪", "旅").length, 0);
  assert.deepEqual(parseOPML(opml(db.changes(0).sources)).get(url), [
    "旅/鉄道",
    "北海道",
  ]);
  await collector.refresh(s.id);
  assert.equal(db.rows("SELECT * FROM polls").length, 1);
  assert.deepEqual(db.changes(0).sources[0].extraFolders, ["北海道"]);
  apply(db, "phone", [{ ...operation, id: "undo-folders", value: [] }]);
  assert.equal(db.find("雪", "北海道").length, 0);
  assert.equal(db.find("雪").length, 1);
});

test("similar headlines group across publishers without sharing IDs, read state or old stories", async () => {
  const db = new Store();
  let now = Date.now();
  db.now = () => now;
  let title = "北海道のフェリー、来春から毎日２便に増便";
  let n = 0;
  const c = new Collector(db, async () => response(feed(title, "/item" + ++n)));
  async function add(i: number) {
    const s = await c.subscribe({ url: url + i });
    return db.all("articles").find((a) => a.sourceId === s.id)!;
  }
  const a = await add(1);
  title = "北海道のフェリー 来春から毎日2便に増便へ";
  const b = await add(2);
  assert.ok(a.storyId);
  assert.equal(a.storyId, b.storyId);
  assert.notEqual(a.id, b.id);
  apply(db, "phone", [
    {
      id: "markOne",
      base: a.version,
      field: "read",
      target: a.id,
      value: true,
    },
  ]);
  assert.equal(db.article(b.id).read, false);
  now += 8 * 86400000;
  assert.notEqual((await add(3)).storyId, b.storyId);
});

test("a batch sees earlier writes, preserves conflicts on replay and replaces the search document", async () => {
  const db = new Store();
  const c = new Collector(db, async () => response(feed()));
  await c.subscribe({ url });
  const article = db.find("雪の旅")[0];
  const target = article.id;
  const tag = {
    target,
    id: "tags",
    field: "tags",
    value: ["夜行寝台"],
    base: article.version,
  } as const;
  const read = {
    target,
    id: "read",
    field: "read",
    value: true,
    base: article.version,
  } as const;
  const unread = { ...read, id: "unread", value: false };
  const stale = { ...read, id: "stale" };
  const ops = [read, unread, stale, stale, { ...tag, value: [...tag.value] }];
  for (let i = 0; i < 2; i++)
    assert.deepEqual(apply(db, "batch", ops).conflicts, [stale, stale]);
  assert.equal(db.article(target).read, false);
  assert.equal(db.article(target).version, article.version + 3);
  assert.equal(db.find("夜行寝台").length, 1);
  const replace = {
    ...tag,
    id: "replace",
    base: db.article(target).version,
    value: ["深夜特急"],
  };
  const missing = { ...read, target: "missing", id: "missing" };
  assert.throws(() => apply(db, "batch", [replace, missing]));
  assert.equal(db.find("夜行寝台").length, 1);
  assert.equal(db.find("深夜特急").length, 0);
  apply(db, "batch", [replace]);
  assert.equal(db.find("夜行寝台").length, 0);
  assert.equal(db.find("深夜特急").length, 1);
  assert.equal(db.find("雪の旅").length, 1);
  db.db.close();
});

test("HTML wraps inside a paragraph are spaces, not new translation anchors", () => {
  const html =
    "<p>One winter, we believed that\n<em>all</em> the ferries would\nleave on time.</p>\n" +
    "<p>The next\nboat was late.</p><h4>Winter\nschedule</h4>" +
    "<ul><li>First\nitem</li><li>Second</li></ul><pre>if ready:\n    sail()</pre>";
  const expected = [
    "One winter, we believed that all the ferries would leave on time.",
    "The next boat was late.",
    "Winter schedule",
    "First item",
    "Second",
    "if ready:\n    sail()",
  ];
  for (const raw of [
    '<feed><entry><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">' +
      html +
      "</div></content></entry></feed>",
    '<feed><entry><content type="html"><![CDATA[' +
      html +
      "]]></content></entry></feed>",
    "<rss><channel><item><description>" +
      html.replaceAll("<", "&lt;").replaceAll(">", "&gt;") +
      "</description></item></channel></rss>",
    JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Test",
      items: [{ id: "1", content_html: html }],
    }),
  ])
    assert.deepEqual(parseFeed(raw, url).items[0].paragraphs, expected);
  assert.deepEqual(
    articleText("<article>" + html + "</article>", url).paragraphs,
    expected,
  );
});

test("feed text around nested blocks, explicit breaks and inline formatting stays ordered", () => {
  const html =
    '<div>Before<blockquote><p>A\n<a href="/">link</a>.</p><p>Next<br>line</p></blockquote>After</div><ol><li>Item<ul><li>Detail</li></ul></li></ol>';
  const raw = JSON.stringify({
    version: "https://jsonfeed.org/version/1.1",
    title: "Test",
    items: [{ id: "1", content_html: html }],
  });
  assert.deepEqual(parseFeed(raw, url).items[0].paragraphs, [
    "Before",
    "A link.",
    "Next",
    "line",
    "After",
    "Item",
    "Detail",
  ]);
});

test("pre blocks retain language, whitespace and paragraph indices without treating inline code as blocks", () => {
  const html =
    '<p>Use <code>print</code>.</p><pre><code class="language-python"><span>if ok:</span><br/>    print(&quot;船&quot;)</code></pre><pre> </pre><pre data-lang="long invalid label">  &lt;stdout&gt;</pre><p>Done.</p>';
  const expected = [
    "Use print.",
    'if ok:\n    print("船")',
    "  <stdout>",
    "Done.",
  ];
  for (const article of [
    articleText("<article>" + html + "</article>", url),
    parseFeed(
      "<rss><channel><item><description><![CDATA[" +
        html +
        "]]></description></item></channel></rss>",
      url,
    ).items[0],
    parseFeed(
      '<feed><entry><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">' +
        html +
        "</div></content></entry></feed>",
      url,
    ).items[0],
    parseFeed(
      JSON.stringify({
        version: "https://jsonfeed.org/version/1.1",
        title: "Test",
        items: [{ id: "1", content_html: html }],
      }),
      url,
    ).items[0],
  ]) {
    assert.deepEqual(article.paragraphs, expected);
    assert.deepEqual(article.codeBlocks, { 1: "python", 2: "" });
  }
});

test("RSS code colours use UTF-16 offsets and survive sync and pinned versions", async () => {
  const db = new Store();
  const code = 'const port = "広島 🚢"; // 港\nfunction next() { return 42; }';
  const raw = feed().replace(
    "<p>こんばんは</p>",
    '<p>Intro</p><pre><code class="language-ts">' +
      code +
      '</code></pre><pre data-lang="not-real">unaltered</pre>',
  );
  let body = raw;
  const collector = new Collector(db, async () => response(body));
  const s = await collector.subscribe({ url });
  const [a] = db.all("articles");
  assert.deepEqual(a.paragraphs, ["Intro", code, "unaltered"]);
  assert.deepEqual(Object.keys(a.syntax ?? {}), ["1"]);
  const tokens = a.syntax!["1"].map(([start, end, tone]) => [
    code.slice(start, end),
    tone,
  ]);
  assert.deepEqual(tokens, [
    ["const", 0],
    ['"広島 🚢"', 2],
    ["// 港", 5],
    ["function", 0],
    ["next", 1],
    ["return", 0],
    ["42", 3],
  ]);
  assert.deepEqual(db.changes(0).articles[0].syntax, a.syntax);
  assert.equal((await collector.refresh(s.id)).count, 0);
  body = feed();
  await collector.refresh(s.id);
  assert.equal(db.article(a.id).syntax, undefined);
  assert.deepEqual(db.article(a.id, a.revision).syntax, a.syntax);
  db.db.close();
});

test("embedded TypeScript keeps its palette and offsets after plain text and CRLF", async () => {
  const code = '🚢\r\n<script lang="ts">const n: number = 7;</script>\r\n';
  const item: Pick<Entry, "paragraphs" | "codeBlocks" | "syntax"> = {
    paragraphs: [code, code],
    codeBlocks: { 0: "HTML", 1: "not-real" },
  };
  await highlightCode([item]);
  assert.equal(item.syntax?.[1], undefined);
  assert.deepEqual(
    item.syntax?.[0].map(([from, to, tone]) => [code.slice(from, to), tone]),
    [
      ["script", 0],
      ["lang", 3],
      ['"ts"', 2],
      ["const", 0],
      ["number", 4],
      ["7", 3],
      ["script", 0],
    ],
  );
});

test("later extracts shell syntax but does not infer arbitrary preformatted prose", async () => {
  const db = new Store();
  const collector = new Collector(db, async () =>
    response(
      "<html><article><p>Intro</p><pre>curl https://example.test</pre><pre>text only</pre></article></html>",
    ),
  );
  const article = await collector.later({ url }, "phone");
  assert.ok(article.syntax?.[1]?.length);
  assert.equal(article.syntax?.[2], undefined);
  db.db.close();
});

test("concurrent syntax batches keep offsets local and never change source text", async () => {
  const bodies = [
    "def ferry():\n    return None",
    "fn ferry() {}",
    "package ferry\nfunc main() {}",
    'const port = "🚢";',
    '{"port": "広島"}',
  ];
  const items: Pick<Entry, "paragraphs" | "codeBlocks" | "syntax">[] =
    bodies.map((text) => ({ paragraphs: [text], codeBlocks: { 0: "" } }));
  await Promise.all(items.map((item) => highlightCode([item])));
  for (const [i, item] of items.entries()) {
    assert.deepEqual(item.paragraphs, [bodies[i]]);
    assert.ok(item.syntax?.[0].length);
    let prior = 0;
    for (const [from, to] of item.syntax[0]) {
      assert.ok(prior <= from && from < to && to <= bodies[i].length);
      prior = to;
    }
  }
});

test("reader keeps heading ranks and paragraph positions across feeds and standalone HTML", () => {
  const url = "https://example.org";
  const blocks =
    "<h2>New <em>routes</em></h2><p>Take the ferry.</p><h3>Port<br/>access</h3><h4></h4><pre>echo ok</pre><h6>Notes</h6>";
  for (const a of [
    articleText("<article><h1>Travel</h1>" + blocks + "</article>", url),
    parseFeed(
      "<rss><channel><item><description><![CDATA[" +
        blocks +
        "]]></description></item></channel></rss>",
      url,
    ).items[0],
    parseFeed(
      '<feed><entry><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">' +
        blocks +
        "</div></content></entry></feed>",
      url,
    ).items[0],
    parseFeed(
      JSON.stringify({
        version: "https://jsonfeed.org/version/1.1",
        title: "News",
        items: [{ id: "1", content_html: blocks }],
      }),
      url,
    ).items[0],
  ]) {
    assert.deepEqual(a.paragraphs, [
      "New routes",
      "Take the ferry.",
      "Port access",
      "echo ok",
      "Notes",
    ]);
    assert.deepEqual(a.headings, { 0: 2, 2: 3, 4: 6 });
    assert.deepEqual(a.codeBlocks, { 3: "" });
  }
  const page = articleText(
    '<article><h1>Title</h1><h1>Part two</h1><div role="heading" aria-level="3"><span>Path</span></div><p>Short</p></article>',
    url,
  );
  assert.deepEqual(page.headings, { 0: 1, 1: 3 });
  const rss = parseFeed(
    "<rss><channel><item><title>Travel</title><description><![CDATA[<h1>Travel</h1>" +
      blocks +
      "]]></description></item></channel></rss>",
    url,
  ).items[0];
  assert.equal(rss.paragraphs[0], "New routes");
  assert.deepEqual(rss.headings, { 0: 2, 2: 3, 4: 6 });
  assert.deepEqual(rss.codeBlocks, { 3: "" });
});

test("technical headings, notes and code survive reader scoring without permalink glyphs", () => {
  const prose = "The route follows the coast before turning north. ".repeat(12);
  for (const body of ["Short", prose]) {
    const result = articleText(
      `<article><p>${body}</p>
        <h2 id="share-routes">Share routes <a href="#share-routes">#</a></h2>
        <p>Plan the next leg.</p>
        <aside role="note" class="callout"><p>Check the tide.</p></aside>
        <h3 id="shared-files">Shared files <a href="#shared-files">¶</a></h3>
        <pre><code># keep this</code></pre>
        <aside>Promo</aside><div class="share-buttons">Copy</div>
        <aside role="note" hidden>Hidden</aside></article>`,
      "https://example.org/port",
    );
    assert.deepEqual(result.headings, { 1: 2, 4: 3 });
    assert.deepEqual(result.paragraphs.slice(1), [
      "Share routes",
      "Plan the next leg.",
      "Check the tide.",
      "Shared files",
      "# keep this",
    ]);
    assert.ok(Object.hasOwn(result.codeBlocks ?? {}, 5));
  }
});

test("the reader scores the main story and retains only its structure and literal code", () => {
  const prose = "Rain over the islands, a few knots of wind, and a late boat. "
    .repeat(12)
    .trim();
  const html = `<div><h1>Directory</h1><p>Browse</p></div>
    <div id="post"><h1>Night crossing</h1>
    <div class="byline"><p>Someone</p></div><p>Author</p><p>Graphics by</p>
    <p>${prose}<button>Share</button><span aria-hidden="true">#</span></p>
    <h2>Timetable</h2><p>${prose}</p>
    <pre><button>Copy</button><code class="language-js"><span class="comment">// sail</span>
  go(&lt;time&gt;)</code></pre><section class="related-posts"><p>More</p></section>
    <div><a href="/all">All work</a> · <a href="/text">Markdown</a></div></div>`;
  const result = articleText(html, url);
  assert.equal(result.title, "Night crossing");
  assert.deepEqual(result.paragraphs, [
    prose,
    "Timetable",
    prose,
    "// sail\n  go(<time>)",
  ]);
  assert.deepEqual(result.headings, { 1: 2 });
  assert.deepEqual(result.codeBlocks, { 3: "js" });
});

test("RSS, JSON Feed, Atom XHTML and short pages drop controls without stripping inline links", () => {
  const block = `<div><nav>Archive</nav><div role="button">Follow</div><p>See <a href="/pier">the pier</a>.</p>
    <aside>Sale</aside><div class="share-buttons">Share</div>
    <p style="display:none">Hidden</p><h3>Deck</h3><p>Stay<button>Like</button> dry.</p>
    <footer>Other posts</footer></div>`;
  for (const result of [
    articleText("<main>" + block + "</main>", url),
    parseFeed(
      "<rss><channel><item><description><![CDATA[" +
        block +
        "]]></description></item></channel></rss>",
      url,
    ).items[0],
    parseFeed(
      '<feed><entry><content type="xhtml">' +
        block +
        "</content></entry></feed>",
      url,
    ).items[0],
    parseFeed(
      JSON.stringify({
        version: "https://jsonfeed.org/version/1.1",
        title: "feed",
        items: [{ id: "one", content_html: block }],
      }),
      url,
    ).items[0],
  ]) {
    assert.deepEqual(result.paragraphs, ["See the pier.", "Deck", "Stay dry."]);
    assert.deepEqual(result.headings, { 1: 3 });
  }
});

test("static galleries, stills, timed transcripts and disclosures preserve paragraph coordinates", () => {
  const body = `<p>Opening <a href="/other.jpg">link</a> in prose.</p>
    <p><a href="/scene.webp">Two sailors</a> · Afternoon aboard</p>
    <p><a href="/trip.mp4">The crossing</a> · <a href="/still.jpg">Still image</a></p>
    <p><a href="/trip.vtt?lang=en">Timed captions</a></p>
    <details><summary>Transcript and sound</summary><p>0:00 We leave.</p><p>0:13 A wave.</p></details>
    <h2>At sea</h2><p>Storms</p><figure><img src="/cloud.jpg" alt="Sky"><figcaption>Rain</figcaption></figure>
    <details><summary>Timetable</summary><p>Mon–Fri</p></details>
    <img src="file:///private"><img src="/pixel.jpg" width="1"><pre>go()</pre>`;
  const result = articleText("<article>" + body + "</article>", url);
  const rss = parseFeed(
    "<rss><channel><item><title>Story</title><description><![CDATA[" +
      body +
      "]]></description></item></channel></rss>",
    url,
  ).items[0];
  for (const a of [result, rss]) {
    assert.deepEqual(a.paragraphs, [
      "Opening link in prose.",
      "At sea",
      "Storms",
      "go()",
    ]);
    assert.deepEqual(a.headings, { 1: 2 });
    assert.deepEqual(a.codeBlocks, { 3: "" });
    assert.deepEqual(
      a.inserts?.map((i) => [i.before, i.kind, i.label]),
      [
        [1, "photo", "Two sailors"],
        [1, "photo", "The crossing"],
        [1, "transcript", ""],
        [3, "photo", "Sky"],
        [3, "details", "Timetable"],
      ],
    );
    assert.deepEqual(a.inserts?.[2], {
      before: 1,
      kind: "transcript",
      label: "",
      lines: ["0:00 We leave.", "0:13 A wave."],
    });
    assert.deepEqual(a.inserts?.[0], {
      before: 1,
      kind: "photo",
      label: "Two sailors",
      caption: "Afternoon aboard",
      url: new URL("/scene.webp", url).href,
    });
  }
});
