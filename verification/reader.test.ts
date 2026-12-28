import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { apply, ingest } from "../services/host/library.ts";
import { expireBodies } from "../services/host/retention.ts";
import { prepareNext } from "../services/ai/brief.ts";
import { findEvidence } from "../services/ai/evidence.ts";
import { ask } from "../services/ai/chat.ts";
import { operations } from "../packages/contracts/operations.ts";
import type {
  ArticleEdit,
  ArticleOp,
} from "../packages/contracts/operations.ts";
import type { Source } from "../packages/contracts/api.ts";
process.env.YOMU_MOCK = "1";
const url = "https://example.org/winter";
const quote = "フェリー";
const rss = {
  title: "季節",
  items: [
    {
      guid: "one",
      title: "冬の始発",
      url,
      paragraphs: ["🌊フェリー…"],
      tags: [],
      partial: true,
      published: 1,
    },
  ],
};
const source: Source = {
  id: "one",
  title: "船",
  url: url + "/rss",
  status: "正常",
  muted: false,
  blocked: false,
  render: false,
  folder: "",
};
function fixture() {
  const db = new Store();
  db.settings = { ...db.settings, later: { minimum: 0, provider: "mock" } };
  db.put("sources", source);
  ingest(db, source, rss);
  const id = db.all("articles")[0].id;
  const article = () => db.article(id);
  const edit = (change: ArticleEdit) =>
    apply(db, "reader", [
      { id: randomUUID(), target: id, ...change, base: article().version },
    ]);
  return { db, id, article, edit };
}
const mark = {
  id: "mark",
  revision: 1,
  paragraph: 0,
  start: 2,
  quote,
  note: "冬",
  tags: ["船"],
};
test("translation highlights keep their own UTF-16 range and immutable text, never a source quote", () => {
  const { db, article, edit } = fixture();
  const translation = "🌊港と港";
  const h = { ...mark, translation, start: 4, quote: "港" };
  const save = (value: typeof h) => edit({ field: "annotation", value });
  assert.throws(() => save({ ...h, paragraph: 1 }));
  assert.throws(() => save({ ...h, start: 3 }));
  const op = {
    id: "op",
    target: article().id,
    base: 1,
    field: "annotation",
    value: h,
  };
  assert.deepEqual(operations.parse([op]), [op]);
  assert.throws(() =>
    operations.parse([
      { ...op, value: { ...h, translation: "a".repeat(65537) } },
    ]),
  );
  assert.throws(() =>
    edit({ field: "annotation", value: { ...mark, quote: "港" } }),
  );
  edit({ field: "annotation", value: { ...mark, id: "original" } });
  save(h);
  const cursor = db.changes(0).cursor;
  assert.throws(() => save({ ...h, translation: translation + "です" }));
  assert.throws(() => save({ ...h, start: 2 }));
  save({ ...h, note: "二番目" });
  assert.deepEqual(db.changes(cursor).articles[0].highlights?.[1], {
    ...h,
    note: "二番目",
  });
  assert.deepEqual(article().paragraphs, rss.items[0].paragraphs);
  edit({ field: "annotation", value: h.id });
  assert.deepEqual(article().highlights, [{ ...mark, id: "original" }]);
});
test("one page fetch before AI, earlier highlights, archive pins and restore", async () => {
  const { db, id, article, edit } = fixture();
  let calls = 0;
  const collector = new Collector(db, async (href) => {
    calls++;
    assert.equal(db.db.isTransaction, false);
    return {
      status: 200,
      url: href,
      headers: {},
      bytes: Buffer.from(
        "<article><p>🌊フェリーの冬ダイヤ</p><p>始発は朝6時です。</p></article>",
      ),
    };
  });
  assert.throws(() =>
    edit({ field: "annotation", value: { ...mark, start: 1 } }),
  );
  edit({ field: "annotation", value: mark });
  await Promise.all([
    collector.later({ url }, "phone"),
    collector.later({ url }, "mac"),
  ]);
  assert.equal(await prepareNext(db), false);
  await Promise.all([collector.expandNext(), collector.expandNext()]);
  assert.equal(calls, 1);
  assert.equal(article().revision, 2);
  assert.equal(article().content, "full");
  assert.equal(article().paragraphs[1], "始発は朝6時です。");
  assert.equal(ingest(db, source, rss), 0);
  assert.equal(article().revision, 2);
  assert.equal(await prepareNext(db), true);
  const summary = article().reading?.brief?.summary;
  assert.ok(summary);
  const first = db.articles([{ articleId: id, revision: 1 }])(id, 1);
  assert.equal(first.reading, undefined);
  assert.deepEqual(first, db.article(id, 1));
  edit({ field: "archive", value: true });
  assert.ok(
    article().read && !article().saved && article().reading?.archivedAt,
  );
  edit({ field: "saved", value: true });
  assert.equal(article().reading?.brief?.summary, summary);
  assert.equal(await prepareNext(db), false);
  edit({ field: "archive", value: true });
  ingest(db, source, {
    ...rss,
    items: [
      {
        ...rss.items[0],
        title: "春の改訂",
        author: "春の編集部",
        image: "https://example.org/spring.jpg",
      },
    ],
  });
  const now = db.now();
  db.now = () => now + 91 * 86400000;
  expireBodies(db);
  const read = db.articles(
    [1, 2, 1].map((revision) => ({ articleId: id, revision })),
  );
  assert.equal(read(id, 2).reading?.brief?.summary, summary);
  assert.equal(read(id, 1).reading, undefined);
  assert.equal(read(id, 1).read, true);
  assert.equal(read(id).author, "春の編集部");
  assert.equal(read(id, 1).image, undefined);
  assert.equal(read(id, 1).author, undefined);
  assert.equal(read(id, 1).paragraphs[0], rss.items[0].paragraphs[0]);
  edit({ field: "position", value: { revision: 1, paragraph: 0, offset: 2 } });
  assert.equal(article().position?.revision, 1);
  assert.throws(
    () =>
      edit({
        field: "position",
        value: { revision: 99, paragraph: 0, offset: 0 },
      }),
    { status: 404 },
  );
  assert.equal(article().position?.offset, 2);
  edit({ field: "annotation", value: { ...mark, note: "確認済み" } });
  assert.equal(article().highlights?.[0].note, "確認済み");
  edit({ field: "annotation", value: mark.id });
  assert.deepEqual(article().highlights, []);
});
test("failed or revoked expansion keeps the excerpt and does not retry in the background", async () => {
  const { db, edit, article } = fixture();
  const c = new Collector(db, async () => {
    throw Error("offline");
  });
  edit({ field: "saved", value: true });
  await c.expandNext();
  assert.equal(article().content, "excerpt");
  assert.equal(await c.expandNext(), false);
  assert.deepEqual(article().paragraphs, rss.items[0].paragraphs);
});
test("search returns only verified passages and rechecks permission on submit", async () => {
  const { db, id } = fixture();
  const second = { ...source, id: "two" };
  db.put("sources", second);
  ingest(db, second, {
    ...rss,
    items: [{ ...rss.items[0], url: url + "#title" }],
  });
  assert.equal(
    db.all("articles").find((a) => a.sourceId === "two")?.duplicateOf,
    id,
  );
  const search = (question: string) => findEvidence(db, { question }).citations;
  assert.deepEqual(search("冬の始発"), []);
  const evidence = search("フェリーについて教えて");
  assert.deepEqual(
    evidence.map((e) => e.articleId),
    [id],
  );
  const request = { question: "いつ？", evidence, provider: "mock" };
  const response = await ask(db, request);
  assert.equal(response.citations[0]?.articleId, id);
  await assert.rejects(
    ask(db, { ...request, evidence: [{ ...evidence[0], quote: "作り話" }] }),
  );
  db.put("sources", { ...source, blocked: true });
  assert.deepEqual(search("フェリー"), []);
  await assert.rejects(ask(db, request));
});
test("offline annotation changes and archive replay in order without clobbering another device", () => {
  const { db, id, article } = fixture();
  const action = (change: ArticleEdit): ArticleOp => ({
    id: randomUUID(),
    target: id,
    ...change,
    base: 1,
  });
  const batch = [
    action({ field: "read", value: true }),
    action({ field: "saved", value: true }),
    action({ field: "annotation", value: mark }),
    action({ field: "annotation", value: { ...mark, note: "メモ" } }),
    action({ field: "archive", value: true }),
  ];
  for (let i = 0; i < 2; i++)
    assert.equal(apply(db, "phone", batch).conflicts.length, 0);
  assert.equal(article().highlights?.[0].note, "メモ");
  assert.ok(article().reading?.archivedAt);
  assert.equal(
    apply(db, "tablet", [action({ field: "annotation", value: mark })])
      .conflicts.length,
    1,
  );
  assert.equal(
    apply(db, "tablet", [
      action({ field: "annotation", value: { ...mark, id: "another" } }),
    ]).conflicts.length,
    0,
  );
});
test("revoking a source while a page is in flight discards the fetched text", async () => {
  const { db, edit, article } = fixture();
  edit({ field: "saved", value: true });
  const c = new Collector(db, async (href) => {
    db.put("sources", { ...source, blocked: true });
    return {
      status: 200,
      url: href,
      headers: {},
      bytes: Buffer.from("<article><p>this must not be imported</p></article>"),
    };
  });
  await c.expandNext();
  assert.equal(article().content, "excerpt");
  assert.equal(
    await prepareNext(db, async () => {
      throw Error("unexpected call");
    }),
    true,
  );
  assert.equal(article().reading?.brief?.status, "failed");
  assert.deepEqual(db.find("imported"), []);
});
