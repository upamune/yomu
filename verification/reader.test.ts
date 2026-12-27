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
import type { Op, Source } from "../packages/contracts/api.ts";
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
  const edit = (field: Op["field"], value: Op["value"]) =>
    apply(db, "reader", [
      { id: randomUUID(), target: id, field, value, base: article().version },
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
  assert.throws(() => edit("annotation", { ...mark, start: 1 }));
  edit("annotation", mark);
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
  edit("archive", true);
  assert.ok(
    article().read && !article().saved && article().reading?.archivedAt,
  );
  edit("saved", true);
  assert.equal(article().reading?.brief?.summary, summary);
  assert.equal(await prepareNext(db), false);
  edit("archive", true);
  ingest(db, source, {
    ...rss,
    items: [{ ...rss.items[0], title: "春の改訂" }],
  });
  const now = db.now();
  db.now = () => now + 91 * 86400000;
  expireBodies(db);
  assert.equal(db.article(id, 2).reading?.brief?.summary, summary);
  assert.equal(db.article(id, 1).paragraphs[0], rss.items[0].paragraphs[0]);
  edit("annotation", { ...mark, note: "確認済み" });
  assert.equal(article().highlights?.[0].note, "確認済み");
  edit("annotation", mark.id);
  assert.deepEqual(article().highlights, []);
});
test("failed or revoked expansion keeps the excerpt and does not retry in the background", async () => {
  const { db, edit, article } = fixture();
  const c = new Collector(db, async () => {
    throw Error("offline");
  });
  edit("saved", true);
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
  const action = (field: Op["field"], value: Op["value"]): Op => ({
    id: randomUUID(),
    target: id,
    field,
    value,
    base: 1,
  });
  const batch = [
    action("read", true),
    action("saved", true),
    action("annotation", mark),
    action("annotation", { ...mark, note: "メモ" }),
    action("archive", true),
  ];
  for (let i = 0; i < 2; i++)
    assert.equal(apply(db, "phone", batch).conflicts.length, 0);
  assert.equal(article().highlights?.[0].note, "メモ");
  assert.ok(article().reading?.archivedAt);
  assert.equal(
    apply(db, "tablet", [action("annotation", mark)]).conflicts.length,
    1,
  );
  assert.equal(
    apply(db, "tablet", [action("annotation", { ...mark, id: "another" })])
      .conflicts.length,
    0,
  );
});
test("revoking a source while a page is in flight discards the fetched text", async () => {
  const { db, edit, article } = fixture();
  edit("saved", true);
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
