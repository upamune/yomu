import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../services/host/store.ts";
import { ingest } from "../services/host/library.ts";
import { checkIntake, intake } from "../services/host/intake.ts";
import { parseFeed, parseOPML, articleText } from "../services/host/parse.ts";

const source = {
  id: "s",
  title: "s",
  url: "https://example.org/feed",
  folder: "",
  status: "正常",
  muted: false,
  blocked: false,
  render: false,
};
const entry = (n: number) => ({
  guid: String(n),
  title: "item " + n,
  url: "https://example.org/" + n,
  tags: [],
  published: 1700000000000 + n,
  paragraphs: ["共通の見出し"],
});
const tooLarge = { status: 413 };
test("apply feed and article bounds to XML, JSON, web pages and direct ingest", (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const json = (items: unknown[]) =>
    JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "fixture",
      items,
    });
  const text = (body: string) =>
    parseFeed(json([{ id: "1", content_text: body }]), source.url);
  assert.equal(
    text("ok\n".repeat(intake.paragraphs)).items[0].paragraphs.length,
    intake.paragraphs,
  );
  assert.throws(() => text("ok\n".repeat(intake.paragraphs + 1)), tooLarge);
  assert.throws(() => text("x".repeat(intake.paragraphLength + 1)), tooLarge);
  assert.throws(() => text(("あ".repeat(10000) + "\n").repeat(9)), tooLarge);
  assert.throws(
    () => articleText("<p>test</p>".repeat(intake.paragraphs + 1), source.url),
    tooLarge,
  );
  assert.throws(
    () =>
      parseFeed(
        "<rss><channel><item><description>" +
          "word\n".repeat(intake.paragraphs + 1) +
          "</description></item></channel></rss>",
        source.url,
      ),
    tooLarge,
  );
  assert.throws(
    () =>
      parseFeed(
        "<rss><channel>" +
          "<item/>".repeat(intake.batch + 1) +
          "</channel></rss>",
        source.url,
      ),
    tooLarge,
  );
  assert.throws(
    () =>
      parseFeed(json(Array(intake.batch + 1).fill({ id: "1" })), source.url),
    tooLarge,
  );
  assert.throws(
    () =>
      ingest(db, source, {
        title: "s",
        items: Array(intake.batch + 1).fill(entry(1)),
      }),
    tooLarge,
  );
  const paragraphs = Array(16).fill("x".repeat(16384));
  const items = Array.from({ length: 17 }, (_, i) => ({
    ...entry(i),
    paragraphs,
  }));
  assert.throws(() => ingest(db, source, { title: "s", items }), tooLarge);
  assert.equal(db.all("articles").length, 0);
});
test("a full source keeps saved data, rejects the entire update, and allows unchanged polls", (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  db.put("sources", source);
  const feed = { title: "s", items: [entry(1)] };
  ingest(db, source, feed);
  const [article] = db.all("articles");
  article.saved = true;
  db.put("articles", article);
  db.run(
    `WITH RECURSIVE nums(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM nums WHERE i<?)
    INSERT INTO headlines(id,source) SELECT 'existing-'||i,? FROM nums`,
    intake.sourceArticles - 1,
    source.id,
  );
  assert.equal(ingest(db, source, feed), 0);
  assert.throws(
    () =>
      ingest(db, source, {
        title: "s",
        items: [{ ...entry(1), title: "changed" }, entry(2)],
      }),
    tooLarge,
  );
  assert.deepEqual(db.all("articles"), [article]);
  assert.equal(db.one("SELECT count(*) n FROM revisions").n, 1);
  db.run(
    `WITH RECURSIVE nums(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM nums WHERE i<?)
    INSERT INTO headlines(id,source) SELECT 'other-'||i,'other' FROM nums`,
    intake.libraryArticles - intake.sourceArticles,
  );
  assert.throws(() => checkIntake(db, "new", 1, 1, 1), tooLarge);
  assert.throws(() => checkIntake(db, "s", 0, intake.revisions, 1), tooLarge);
  assert.throws(
    () => checkIntake(db, "s", 0, 1, intake.revisionBytes),
    tooLarge,
  );
});
test("OPML bounds apply to empty folders and repeated URLs as well as distinct subscriptions", () => {
  const xml = (children: string) =>
    "<opml><body>" + children + "</body></opml>";
  const folder = (depth: number, child = "") =>
    xml(
      '<outline text="A">'.repeat(depth) + child + "</outline>".repeat(depth),
    );
  const link = '<outline xmlUrl="https://example.org/feed"/>';
  assert.deepEqual(parseOPML(folder(intake.opmlDepth, link)).get(source.url), [
    Array(intake.opmlDepth).fill("A").join("/"),
  ]);
  assert.throws(() => parseOPML(folder(intake.opmlDepth + 1)), tooLarge);
  assert.throws(
    () => parseOPML(xml(link.repeat(intake.outlines + 1))),
    tooLarge,
  );
  assert.throws(() => parseOPML(xml(" ".repeat(intake.opmlBytes))), tooLarge);
});
test("story peers with tied timestamps are paged and retain exact matches on the last page", (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const published = entry(1).published;
  db.atomic(() => {
    for (let i = 0; i <= 500; i++) {
      const id = String(i).padStart(4, "0");
      db.run("INSERT INTO library(kind,id,body) VALUES('articles',?,'{}')", id);
      db.run(
        "INSERT INTO headlines VALUES(?,?,?,?,?,?)",
        id,
        "other",
        published,
        "peer",
        entry(i).url,
        "g",
      );
    }
  });
  const reads = t.mock.method(db, "rows");
  ingest(db, source, { title: "s", items: [{ ...entry(500), published }] });
  const pages = reads.mock.calls
    .filter((call) =>
      call.arguments[0].includes("FROM headlines h JOIN library"),
    )
    .map((call) => call.result?.length);
  assert.deepEqual(pages, [500, 1]);
  assert.equal(
    db.one(
      "SELECT json_extract(body,'$.duplicateOf') id FROM library WHERE kind='articles' AND body!='{}'",
    ).id,
    "0500",
  );
});
test("bound article loads after applying scope and before returning newest search results", (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const hidden = { ...source, id: "hidden", blocked: true };
  for (const s of [source, hidden]) {
    db.put("sources", s);
    ingest(db, s, {
      title: s.id,
      items: Array.from({ length: 120 }, (_, i) =>
        entry(i + (s.blocked ? 200 : 0)),
      ),
    });
  }
  const loads = t.mock.method(db, "many");
  for (const q of ["", "共", "共通の見出し"]) {
    const result = db.find(q, "", {
      allowSource: (s) => !s.blocked,
      limit: 100,
    });
    assert.equal(result.length, 100);
    assert.equal(result[0].published, entry(119).published);
    assert.equal(result[99].published, entry(20).published);
    assert.equal(loads.mock.calls.at(-1)?.result?.size, 100);
  }
  assert.equal(loads.mock.callCount(), 3);
  assert.equal(
    db.find("", undefined, {
      include: (a) => a.published <= entry(5).published,
      limit: 4,
    }).length,
    4,
  );
});

test("the sync cursor resumes without skipping records, edits or deletions across pages", (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const save = (id: string, title = id) =>
    db.put("messages", {
      id,
      thread:title, at:0, provider:"mock",role:"user",
      citations: [],
      text: "あ".repeat(350_000),
    });
  for (let i = 0; i < 17; i++) save(String(i));
  const page = db.changes(0);
  assert.equal(page.reset, true);
  assert.equal(page.more, true);
  assert.equal(page.messages.length, 3);
  const ids = new Set(page.messages.map((p) => p.id));
  save("0", "later");
  db.remove("messages", "1");
  let cursor = page.cursor;
  let updated = false;
  for (let n = 0; n < 10; n++) {
    const delta = db.changes(cursor);
    assert.ok(delta.cursor > cursor);
    assert.ok(!delta.reset);
    assert.ok(Buffer.byteLength(JSON.stringify(delta)) < 4 * 1024 * 1024);
    for (const p of delta.messages) {
      ids.add(p.id);
      if (p.thread === "later") updated = true;
    }
    for (const d of delta.deleted) ids.delete(d.id);
    cursor = delta.cursor;
    if (!delta.more) break;
  }
  assert.ok(updated);
  assert.equal(ids.size, 16);
  assert.ok(!ids.has("1"));
  assert.equal(db.changes(cursor).cursor, cursor);
  assert.equal(db.changes(cursor).messages.length, 0);
  assert.ok(db.changes(cursor + 1).reset);
});
