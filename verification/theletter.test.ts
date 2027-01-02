import assert from "node:assert/strict";
import { test } from "node:test";
import { Collector } from "../services/host/collector.ts";
import type { Reply } from "../services/host/net.ts";
import { Store } from "../services/host/store.ts";
import { theLetterHome } from "../services/host/theletter.ts";

const home = "https://fixture.theletter.jp/";
const latest = home + "posts?sort=latest";
const post = (n: number) =>
  home + "posts/aaaaaaaa-bbbb-cccc-dddd-" + String(n).padStart(12, "0");
const card = (n: number, href = post(n)) => `
  <a href="${href}">
    <div class="support-member-popup">サポートメンバー限定</div>
    <div class="heading-xs lg:heading-sm"> 港の便り ${n} </div>
    <div class="body-md-narrow line-clamp-3">船の話</div>
    <time>2026.01.${String(n).padStart(2, "0")}</time>
    <img src="/cover.jpg">
  </a>`;
const list = (
  cards: string,
) => `<!doctype html><title>島だよりの記事一覧</title>
  <a href="/subscribe">登録</a><a href="/threads/3">スレッド</a>
  ${cards}<a href="/about">概要</a>`;
const article = `<html><title>島だより</title><main><h1>港の便り</h1>
  <div class="web-post"><div class="jsonld-non-paywall">
    <div class="item"><p>港を出た。</p></div><div class="item"><p>島に着いた。</p></div>
  </div><div class="gtm-paywall-imp"><p>登録はこちら</p></div></div>
  <p>関連する記事</p></main></html>`;

test("theLetter offers one latest feed from a home, archive or post and polls just new stories", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let cards =
    card(2, post(2).slice(home.length) + "?utm_source=mail") +
    card(2) +
    card(1) +
    card(3, post(3).replace("fixture.", "other.")) +
    card(4, home + "posts?sort=popular") +
    card(5, home + "threads/5");
  let unchanged = false;
  const seen: string[] = [];
  const c = new Collector(db, async (url, options = {}): Promise<Reply> => {
    assert.equal(db.db.isTransaction, false);
    seen.push(url);
    if (url === latest) {
      assert.equal("origin" in options && options.origin, new URL(home).origin);
      if (unchanged)
        assert.equal(
          "headers" in options && options.headers?.["if-none-match"],
          "v1",
        );
      return {
        url,
        headers: { etag: "v1" },
        status: unchanged ? 304 : 200,
        bytes: Buffer.from(list(cards)),
      };
    }
    return {
      url,
      headers: {},
      status: url === post(1) ? 403 : 200,
      bytes: Buffer.from(article),
    };
  });
  for (const input of [
    home,
    home + "posts",
    latest,
    post(1),
    home + "posts?sort=popular",
  ]) {
    assert.deepEqual(await c.discover(input, true), {
      feeds: [
        {
          url: home,
          title: "島だより",
          headlines: ["港の便り 2", "港の便り 1"],
        },
      ],
      links: [],
    });
  }
  assert.ok(seen.every((x) => x === latest));
  seen.length = 0;
  const s = await c.subscribe({ url: post(1), render: true });
  assert.equal(s.url, home);
  assert.equal(s.render, false);
  assert.equal(s.blocked, false);
  assert.equal((await c.subscribe({ url: latest })).id, s.id);
  assert.deepEqual(seen, [latest, post(2), post(1)]);
  const rows = db.all("articles").sort((a, b) => b.published - a.published);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].published, Date.parse("2026-01-02T00:00:00+09:00"));
  assert.equal(rows[0].title, "港の便り 2");
  assert.equal(rows[0].image, home + "cover.jpg");
  assert.deepEqual(rows[0].paragraphs, ["港を出た。", "島に着いた。"]);
  assert.deepEqual(rows[1].paragraphs, ["船の話"]);
  assert.equal(rows[1].content, "partial");
  seen.length = 0;
  unchanged = true;
  assert.deepEqual(await c.refresh(s.id), { count: 0 });
  unchanged = false;
  cards = card(3) + cards;
  assert.deepEqual(await c.refresh(s.id), { count: 1 });
  assert.deepEqual(seen, [latest, latest, post(3)]);
  assert.equal(db.all("articles").length, 3);
  cards = "";
  await assert.rejects(c.refresh(s.id), /新着記事/);
  assert.equal(db.all("articles").length, 3);
  assert.equal(db.get("sources", s.id)?.status, "要確認");
});

test("theLetter does not treat other sites, private URLs or navigation as public archives", async (t) => {
  for (const url of [
    home + "?key=private",
    home + "threads/4",
    home + "subscribe",
    "https://fixture.theletter.jp.example.org/",
  ]) {
    assert.equal(theLetterHome(new URL(url)), undefined);
  }
  const db = new Store();
  t.after(() => db.db.close());
  const c = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(list(card(1, post(1).replace("fixture.", "other.")))),
  }));
  await assert.rejects(c.discover(home), /新着記事/);
  await assert.rejects(c.subscribe({ url: home }), /新着記事/);
  assert.equal(db.all("sources").length, 0);
});
