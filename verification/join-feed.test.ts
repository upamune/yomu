import assert from "node:assert/strict";
import { test } from "node:test";
import { Collector } from "../services/host/collector.ts";
import { ingest } from "../services/host/library.ts";
import { articleText, parseFeed } from "../services/host/parse.ts";
import { Store } from "../services/host/store.ts";

const home = "https://coast.test/";
const audio = "https://media.test/episode.mp3";
const xml = (item: string) =>
  `<rss version="2.0"><channel><title>港だより</title>${item}</channel></rss>`;
const story = (url: string) =>
  `<item><guid>story</guid><link>${url}</link><title>船旅</title><description>抜粋</description></item>`;
const show = `<item><title>新しい回</title><guid>sound</guid><enclosure type="audio/mpeg" url="${audio}"/><duration>125</duration></item>`;
const site = (db: Store, rss: string) =>
  new Collector(db, async (url) => {
    assert.equal(db.db.isTransaction, false);
    const page = `<html><title>船旅</title><article><h1>船旅</h1><p>港へ続く長い道を歩いた。</p>${url.endsWith("/play") ? `<audio><source src="${audio}"></audio>` : ""}</article></html>`;
    const root =
      '<html><head><link rel="alternate" type="application/rss+xml" href="/feed"></head></html>';
    return {
      url,
      status: 200,
      headers: {},
      bytes: Buffer.from(
        url === home ? root : url.includes("/feed") ? rss : page,
      ),
    };
  });

test("join the selected page and exact same-publisher items, keeping reading state on replay", async () => {
  const db = new Store();
  const rss = xml(story(home + "article?utm_source=news#top"));
  const c = site(db, rss);
  const a = await c.later(
    { url: home + "article", saveNote: "旅のメモ" },
    "test",
  );
  const old = await c.later({ url: home + "older" }, "test");
  const other = await c.later({ url: home + "other" }, "test");
  a.read = true;
  a.position = { revision: 1, paragraph: 0, offset: 3 };
  a.highlights = [
    {
      id: "mark",
      revision: 1,
      paragraph: 0,
      start: 0,
      quote: "港",
      note: "船",
      tags: ["島"],
    },
  ];
  db.put("articles", a);
  const cursor = db.changes(0).cursor;
  const { feeds } = await c.discover(old.url, false, old.id);
  assert.equal(feeds[0].url, home + "feed");
  const source = await c.subscribe({
    url: feeds[0].url,
    fromArticleId: old.id,
    folder: "旅行",
  });
  assert.equal(db.article(old.id).sourceId, source.id);
  assert.equal(db.article(other.id).sourceId, other.sourceId);
  assert.ok(db.get("sources", other.sourceId)?.single);
  assert.equal(ingest(db, source, parseFeed(rss, source.url)), 0);
  assert.equal(db.all("articles").length, 3);
  assert.throws(
    () =>
      ingest(db, source, parseFeed(xml(story(home + "changed")), source.url)),
    /衝突/,
  );
  assert.deepEqual(db.article(a.id), {
    ...a,
    version: a.version + 1,
    source: source.title,
    sourceId: source.id,
  });
  assert.equal(db.changes(cursor).articles.length, 2);
  assert.equal(
    db.one("SELECT source FROM headlines WHERE id=?", a.id).source,
    source.id,
  );
  assert.equal(db.rows("SELECT * FROM events WHERE kind='new'").length, 0);
  await c.subscribe({ url: source.url, fromArticleId: other.id });
  assert.equal(db.get("sources", a.sourceId), undefined);
  assert.equal((await c.later({ url: a.url }, "test")).id, a.id);
});

test("a hosted show matches a single episode by audio, even with no page link", async () => {
  const db = new Store();
  const c = site(db, xml(show));
  const a = await c.later({ url: home + "play" }, "test");
  assert.equal(a.episode?.audio, audio);
  a.played = 37;
  db.put("articles", a);
  const input = { url: "https://shows.test/feed", fromArticleId: a.id };
  const source = await c.subscribe(input);
  await c.subscribe(input);
  const before = db.article(a.id);
  assert.equal(ingest(db, source, parseFeed(xml(show), source.url)), 0);
  assert.deepEqual(db.article(a.id), before);
  assert.equal(before.sourceId, source.id);
  assert.equal(before.episode?.duration, 125);
  assert.equal(before.played, 37);
  assert.equal(db.all("articles").length, 1);
  assert.equal(db.all("sources").length, 1);
  assert.equal(
    articleText(
      '<html><head><meta property="og:audio" content="/a.mp3"></head></html>',
      home,
    ).episode?.audio,
    home + "a.mp3",
  );
  assert.equal(
    articleText(
      '<html><audio src="/a.mp3"></audio><audio src="/b.mp3"></audio></html>',
      home,
    ).episode,
    undefined,
  );
});

test("a syndicator cannot take a private save and a failed association rolls back", async () => {
  const db = new Store();
  const c = site(db, xml(story(home + "article")));
  const a = await c.later({ url: home + "article" }, "test");
  const foreign = await c.subscribe({ url: "https://other.test/feed" });
  assert.equal(db.article(a.id).sourceId, a.sourceId);
  const external = db.all("articles").find((x) => x.sourceId === foreign.id)!;
  await assert.rejects(
    c.subscribe({ url: home + "feed", fromArticleId: external.id }),
  );
  await assert.rejects(
    c.subscribe({ url: home + "feed?key=private", fromArticleId: a.id }),
  );
  assert.equal(db.all("sources").length, 2);
  assert.equal(db.rows("SELECT * FROM polls").length, 1);
  assert.equal(db.article(a.id).sourceId, a.sourceId);
});
