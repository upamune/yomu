import { test } from "node:test";
import assert from "node:assert/strict";
import { Collector } from "../services/host/collector.ts";
import { opml } from "../services/host/parse.ts";
import { Store } from "../services/host/store.ts";

const host = "https://www.youtube.com";
const id = "UC" + "a".repeat(22);
const feed = host + "/feeds/videos.xml?channel_id=" + id;
const canonical = host + "/channel/" + id;
const video = host + "/watch?v=abcde123456";
const xml = `<feed xmlns:media="urn:media"><title>港の便り</title><entry>
  <title>七時の船</title><id>yt:video:abcde123456</id><link rel="alternate" href="${video}"/>
  <author><name>港</name><uri>${canonical}</uri></author>
  <media:group><media:description>晴れの日
  霧の日</media:description><media:thumbnail url="https://i.ytimg.com/vi/abcde123456/hqdefault.jpg"/></media:group>
  </entry></feed>`;
test("YouTube channel, handle, shared video and feed converge on one public subscription and preserve polling validators", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const seen: string[] = [];
  const c = new Collector(db, async (url, options) => {
    assert.equal(db.db.isTransaction, false);
    seen.push(url);
    const conditional =
      options &&
      "headers" in options &&
      options.headers?.["if-none-match"] === "v1";
    const body =
      url === feed
        ? xml
        : url.startsWith(host + "/oembed?")
          ? JSON.stringify({ author_url: host + "/@ferry" })
          : '<html><head><link rel="canonical" href="' +
            canonical +
            '"></head><body><a href="/t/terms">利用規約</a></body></html>';
    return {
      url,
      headers: { etag: "v1" },
      status: conditional ? 304 : 200,
      bytes: Buffer.from(body),
    };
  });
  for (const input of [
    host + "/ferry",
    "https://m.youtube.com/@ferry/videos?si=discard",
    host + "/c/ferry",
    host + "/user/ferry",
    video,
    "https://youtu.be/abcde123456",
    canonical,
    feed,
  ]) {
    assert.deepEqual(await c.discover(input), {
      feeds: [{ title: "港の便り", url: canonical, headlines: ["七時の船"] }],
      links: [],
    });
  }
  assert.ok(seen.every((x) => !x.includes("discard")));
  const s = await c.subscribe({ url: host + "/@ferry", folder: "動画" });
  assert.equal(s.blocked, false);
  assert.equal(s.url, canonical);
  assert.ok(opml([s]).includes(feed));
  assert.equal((await c.subscribe({ url: feed })).id, s.id);
  assert.deepEqual(await c.refresh(s.id), { count: 0 });
  assert.equal(seen.at(-1), feed);
  assert.equal(db.all("sources").length, 1);
  const [a] = db.all("articles");
  assert.deepEqual(a.paragraphs, ["晴れの日", "霧の日"]);
  assert.equal(a.url, video);
  assert.equal(a.author, "港");
  assert.equal(a.content, "partial");
  assert.ok(a.image?.includes("ytimg.com"));
  c.video = async () => ({
    title: a.title,
    paragraphs: ["船が出ます"],
    video: { starts: [2], automatic: false, language: "ja" },
  });
  await c.refreshArticle({ id: a.id, revision: 1, action: "expand" });
  await c.expandNext();
  assert.deepEqual(db.article(a.id).video?.starts, [2]);
});
test("invalid channel metadata cannot direct a feed request elsewhere or fall back to site footer links", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let count = 0;
  const c = new Collector(db, async (url) => {
    count++;
    assert.equal(url, host + "/@ferry");
    return {
      url,
      headers: {},
      status: 200,
      bytes: Buffer.from(
        '<html><head><link rel="canonical" href="https://youtube.com.example.org/channel/' +
          id +
          '"></head></html>',
      ),
    };
  });
  await assert.rejects(c.discover(host + "/@ferry"), /チャンネル/);
  await assert.rejects(
    c.subscribe({ url: host + "/channel/not-an-id" }),
    /チャンネル/,
  );
  assert.equal(count, 1);
});
