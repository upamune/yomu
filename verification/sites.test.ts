import test from "node:test";
import assert from "node:assert/strict";
import { articleText, parseFeed } from "../services/host/parse.ts";
import { socialLink } from "../services/host/social.ts";
import { readBluesky } from "../services/host/bluesky.ts";
import { readStackOverflow } from "../services/host/stack-overflow.ts";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";

const article =
  '<h2>Departure</h2><p>Check in here.</p><pre><code class="language-js">go()</code></pre><button>Share</button>';
const layouts = [
  ["zenn.dev/port/articles/abc", '<div class="znc">BODY</div>'],
  [
    "qiita.com/port/items/abc",
    '<div id="personal-public-article-body">BODY</div>',
  ],
  [
    "note.com/port/n/nabc",
    '<div class="note-common-styles__textnote-body">BODY</div>',
  ],
  [
    "port.hatenablog.com/entry/1",
    '<article><div class="entry-content">BODY</div></article>',
  ],
  ["dev.to/port/abc", '<div id="article-body">BODY</div>'],
  [
    "port.substack.com/p/abc",
    '<div class="body markup">BODY<div class="subscription-widget-wrap">Pay</div></div>',
  ],
  [
    "medium.com/port/abc",
    '<article><div class="meteredContent">BODY</div></article>',
  ],
  ["github.com/port/ship", '<article class="markdown-body">BODY</article>'],
  [
    "github.com/port/ship/issues/5",
    '<div data-testid="issue-body"><div class="markdown-body">BODY</div></div>',
  ],
  [
    "github.com/port/ship/pull/9",
    '<div class="js-issue-body"><div class="comment-body">BODY</div></div>',
  ],
  [
    "github.com/port/ship/releases/tag/v1",
    '<div class="markdown-body">BODY</div>',
  ],
  [
    "en.wikipedia.org/wiki/Ferry",
    '<div class="mw-parser-output"><div class="infobox">Infobox</div>BODY<sup class="reference">[5]</sup></div>',
  ],
  [
    "www.reddit.com/r/port/comments/abc/ship/",
    '<shreddit-post><div slot="text-body">BODY</div></shreddit-post>',
  ],
  [
    "old.reddit.com/r/port/comments/abc/",
    '<div class="thing link"><div class="usertext-body">BODY</div></div>',
  ],
];
for (const [path, layout] of layouts)
  test(
    "keep publisher body, code and headings on " + path.split("/")[0],
    () => {
      const raw =
        "<title>Ship</title><main><p>Activity</p>" +
        layout.replace("BODY", article) +
        '<article class="comment-body markdown-body">Reply</article><p>More</p></main>';
      const item = articleText(raw, "https://" + path);
      assert.equal(item.title, "Ship");
      assert.deepEqual(item.paragraphs, [
        "Departure",
        "Check in here.",
        "go()",
      ]);
      assert.deepEqual(item.headings, { 0: 2 });
      assert.equal(item.codeBlocks?.[2], "js");
    },
  );

test("use the body on feed fragments and keep generic fallback for other markup", () => {
  const raw = '<h1>Ship</h1><div class="znc"><p>One</p></div><p>Replies</p>';
  const feed = parseFeed(
    JSON.stringify({
      title: "feed",
      version: "https://jsonfeed.org/version/1",
      items: [
        {
          url: "https://zenn.dev/port/articles/abc",
          id: "a",
          title: "Ship",
          content_html: raw,
        },
      ],
    }),
    "https://example.test/feed",
  );
  assert.deepEqual(feed.items[0].paragraphs, ["One"]);
  assert.deepEqual(
    articleText(
      "<article><h1>Ship</h1><p>Other</p></article>",
      "https://zenn.dev/port/articles/other",
    ).paragraphs,
    ["Other"],
  );
  assert.deepEqual(
    articleText(
      "<article>" + raw + "</article>",
      "https://zenn.dev.example.org/port/articles/abc",
    ).paragraphs,
    ["One", "Replies"],
  );
});
test("arXiv abstract and authors exclude UI labels and unrelated references", () => {
  const item = articleText(
    '<h1 class="title"><span class="descriptor">Title:</span>Ship</h1><div class="authors"><span class="descriptor">Authors:</span>Ferry</div><blockquote class="abstract"><span class="descriptor">Abstract:</span>A study.</blockquote><p>Download PDF</p>',
    "https://arxiv.org/abs/0000.00000",
  );
  assert.equal(item.title, "Ship");
  assert.equal(item.author, "Ferry");
  assert.deepEqual(item.paragraphs, ["A study."]);
});
test("Hacker News distinguishes text posts from links without importing replies", () => {
  for (const text of ["A new route", ""]) {
    const item = articleText(
      `<div class="fatitem"><span class="titleline"><a href="https://example.test/boat">Ship</a></span><a class="hnuser">Captain</a><div class="toptext">${text}</div></div><div class="commtext">An unrelated reply</div>`,
      "https://news.ycombinator.com/item?id=123",
    );
    assert.equal(item.title, "Ship");
    assert.equal(item.author, "Captain");
    assert.deepEqual(item.paragraphs, [text || "https://example.test/boat"]);
  }
});

const ok = (obj: unknown) => ({
  status: 200,
  headers: {},
  url: "https://example.test",
  bytes: Buffer.from(JSON.stringify(obj)),
});
test("Stack Overflow pairs only the matching accepted answer with a question", async () => {
  const url = "https://stackoverflow.com/q/123?source=test";
  const target = socialLink(url)!;
  assert.equal(target.url, "https://stackoverflow.com/questions/123");
  const fetch = async (url: string) => {
    assert.match(
      url,
      /^https:\/\/api\.stackexchange\.com\/2\.3\/(questions\/123|answers\/789)\?site=stackoverflow&filter=withbody$/,
    );
    return ok({
      items: [
        url.includes("answers")
          ? { answer_id: 789, question_id: 123, body: article }
          : {
              question_id: 123,
              title: "A &amp; B",
              body: "<p>What?</p>",
              accepted_answer_id: 789,
            },
      ],
    });
  };
  const result = await readStackOverflow(target.id, fetch);
  assert.equal(result.title, "A & B");
  assert.deepEqual(result.paragraphs, [
    "What?",
    "承認済みの回答",
    "Departure",
    "Check in here.",
    "go()",
  ]);
  assert.equal(result.headings?.[1], 2);
  assert.equal(result.codeBlocks?.[4], "js");
  await assert.rejects(
    readStackOverflow("123", async () =>
      ok({ items: [{ question_id: 999, title: "Other", body: "Other" }] }),
    ),
  );
});

const did = "did:plc:abcdefghijklmnopqrstuvwx";
const bsUri = `at://${did}/app.bsky.feed.post/`;
const author = { handle: "ferry.test", displayName: "Ferry" };
const quote = { uri: bsUri + "earlier", author, value: { text: "Old news" } };
const media = {
  images: [
    { fullsize: "https://cdn.bsky.app/img/abc", alt: "Ship" },
    { fullsize: "https://example.test/abc" },
  ],
};
test("Bluesky resolves a public post, retains source and quote, and shares no extra fields", async () => {
  const db = new Store();
  const collector = new Collector(db, async () => assert.fail());
  const calls: string[] = [];
  collector.bluesky = (key) =>
    readBluesky(key, async (url) => {
      calls.push(url);
      assert.equal(db.db.isTransaction, false);
      if (url.includes("resolveHandle")) return ok({ did });
      return ok({
        posts: [
          {
            uri: bsUri + "latest",
            record: { text: "News\n\nToday" },
            author,
            embed: { media, record: { record: quote } },
          },
        ],
      });
    });
  const post = await collector.later(
    { url: "https://bsky.app/profile/ferry.test/post/latest?share=unused" },
    "p",
  );
  assert.deepEqual(calls, [
    "https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=ferry.test",
    "https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=" +
      encodeURIComponent(bsUri + "latest"),
  ]);
  assert.equal(post.source, "Bluesky");
  assert.deepEqual(post.paragraphs, ["News", "Today", "Old news"]);
  assert.deepEqual(post.quotedPost, {
    name: "Ferry",
    handle: "ferry.test",
    paragraph: 2,
    id: did + "/post/earlier",
  });
  assert.equal(post.inserts?.length, 1);
  assert.equal(post.inserts?.[0].label, "Ship");
  assert.equal((await collector.later({ url: post.url }, "p")).id, post.id);
  assert.equal(calls.length, 2);
});
test("Bluesky uses DIDs directly and refuses malformed identifiers, unverified results and hidden quotes", async () => {
  assert.throws(() => socialLink("https://bsky.app/profile/invalid/post/abc"));
  assert.equal(
    socialLink("https://bsky.app.example.test/profile/port.test/post/abc"),
    undefined,
  );
  const key = did + "/post/latest";
  const record = { author, uri: bsUri + "latest", record: { text: "News" } };
  for (const reply of [quote, { blocked: true }]) {
    const page = await readBluesky(key, async (url) => {
      assert.ok(url.includes("getPosts"));
      return ok({ posts: [{ ...record, embed: { record: reply } }] });
    });
    assert.equal(!!page.quotedPost, reply === quote);
  }
  await assert.rejects(
    readBluesky(key, async () =>
      ok({ posts: [{ ...record, uri: bsUri + "other" }] }),
    ),
  );
});
