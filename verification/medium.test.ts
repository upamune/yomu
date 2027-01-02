import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchPage } from "../services/ai/web-tools.ts";
import { Collector } from "../services/host/collector.ts";
import { mediumSource, samePermalink } from "../services/host/medium.ts";
import type { Reply } from "../services/host/net.ts";
import { Store } from "../services/host/store.ts";

const home = "https://fixture.medium.com/";
const feed = home + "feed";
const id = "abcde1234567";
const url = home + "harbour-" + id;
const reply = (url: string, body: string, status = 200): Reply => ({
  url,
  status,
  bytes: Buffer.from(body),
  headers: {},
});
const story = (post: string, body: string, guid = post) => `
  <item><title>船旅</title><dc:creator>船長</dc:creator>
    <link>${home}harbour-${post}?source=rss-test</link>
    <guid isPermaLink="false">https://medium.com/p/${guid}</guid>
    ${body}
  </item>`;
const rss = (
  item: string,
) => `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel><title>港だより</title>
  ${story("123456abcdef", '<content:encoded><![CDATA[<p>別の便</p><img src="/_/stat" width="1" height="1">]]></content:encoded>')}
  ${item}</channel></rss>`;
const full = `<content:encoded><![CDATA[<p>出港</p><h3>島へ</h3>
  <figure><img src="/boat.jpg"><figcaption>連絡船</figcaption></figure>
  <pre>abc</pre><p>到着</p><img src="/_/stat" width="1" height="1">]]></content:encoded>`;

test("Medium resolves public profile, publication and article links only", () => {
  for (const publisher of ["@ferry.test", "coast-news"]) {
    const path = "https://medium.com/" + publisher;
    const endpoint = "https://medium.com/feed/" + publisher;
    for (const u of [path, path + "/", path + "/feed", endpoint])
      assert.equal(mediumSource(new URL(u))?.feed, endpoint);
    assert.deepEqual(
      mediumSource(new URL(path + "/new-" + id + "?source=app")),
      { feed: endpoint, id },
    );
  }
  for (const u of [home, feed, url, url + "?utm_medium=web"])
    assert.equal(mediumSource(new URL(u))?.feed, feed);
  for (const u of [
    "https://medium.com/p/" + id,
    "https://medium.com/me",
    "https://fixture.medium.com.example.org/",
    "https://help.medium.com/",
    "https://fixture.medium.com:9000/",
    home + "about",
    url + "?sk=private",
    url + "?token=private",
    home + "nested/story-" + id,
  ])
    assert.equal(mediumSource(new URL(u)), undefined);
  assert(samePermalink(url + "?source=rss-test", url));
  assert(!samePermalink(url + "?sk=private", url));
  assert(!samePermalink(url, home + "other-" + id));
  assert(
    !samePermalink("https://example.org/?source=test", "https://example.org/"),
  );
});

test("Medium matches by ID, recovers a saved link and joins it to the subscription once", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let online = false;
  const seen: string[] = [];
  const c = new Collector(db, async (u) => {
    assert.equal(db.db.isTransaction, false);
    seen.push(u);
    if (!online || u !== feed) return reply(u, "", 403);
    return reply(u, rss(story(id, full)));
  });
  const a = await c.later({ url, saveNote: "メモ" }, "test");
  assert.equal(a.paragraphs.length, 0);
  online = true;
  seen.length = 0;
  const restored = await c.refreshArticle({
    action: "extract",
    id: a.id,
    revision: a.revision,
  });
  assert.equal(restored.title, "船旅");
  assert.equal(restored.author, "船長");
  assert.deepEqual(restored.paragraphs, ["出港", "島へ", "abc", "到着"]);
  assert.equal(restored.headings?.[1], 3);
  assert.equal(restored.codeBlocks?.[2], "");
  assert.equal(restored.image, home + "boat.jpg");
  assert.equal(restored.inserts?.length, 1);
  assert.equal(restored.memos?.[0].text, "メモ");
  const shared = await c.later({ url: url + "?source=app" }, "test");
  assert.equal(shared.id, a.id);
  assert.deepEqual(seen, [feed]);
  assert.deepEqual(await fetchPage(url, c.fetch), {
    url,
    title: "船旅",
    content: "出港 島へ abc 到着",
  });
  assert.deepEqual(await c.discover(url), {
    feeds: [{ url: feed, title: "港だより", headlines: ["船旅", "船旅"] }],
    links: [],
  });
  const s = await c.subscribe({ url: home, render: true });
  assert.equal(s.url, feed);
  assert.equal(s.render, false);
  assert.equal((await c.subscribe({ url })).id, s.id);
  assert.deepEqual(await c.refresh(s.id), { count: 0 });
  assert.equal(db.all("articles").length, 2);
  assert.equal(db.article(a.id).sourceId, s.id);
  assert.equal(db.article(a.id).revision, restored.revision);
  assert.equal(db.all("articles").find((x) => x.id !== a.id)?.image, undefined);
  assert.ok(seen.every((u) => u === feed));
});

test("Medium falls back to public HTML for old posts, previews, inconsistent IDs and invalid RSS", async (t) => {
  for (const body of [
    rss(""),
    rss(story(id, "<description>抜粋</description>")),
    rss(story(id, full, "123456abcdef")),
    "<html>unavailable</html>",
  ]) {
    const db = new Store();
    t.after(() => db.db.close());
    const seen: string[] = [];
    const c = new Collector(db, async (u) => {
      seen.push(u);
      return reply(
        u,
        u === feed
          ? body
          : '<html><article><h1>昔の船</h1><div class="meteredContent"><p>公開本文</p></div></article></html>',
      );
    });
    const a = await c.later({ url }, "test");
    assert.deepEqual(a.paragraphs, ["公開本文"]);
    assert.deepEqual(seen, [feed, url]);
  }
});
