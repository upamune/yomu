import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { apply, ingest } from "../services/host/library.ts";
import {
  socialLink,
  transcriptPage,
  readPost,
} from "../services/host/social.ts";
import { operations } from "../packages/contracts/operations.ts";

const id = "a0b1c2d3e4_";
const watch = "https://www.youtube.com/watch?v=" + id;
const input = {
  title: "First trip",
  author: "Ferry",
  description: "Introduction",
  language: "en",
  automatic: true,
  cues: [
    [0, "The ferry"],
    [2100, "has just arrived."],
    [14500, "How long"],
    [15200, "is the trip?"],
    [34600, "About an hour."],
  ],
};
const author = { name: "Ferry", screen_name: "ferry" };
const response = (status: object) => ({
  url: "https://api.fxtwitter.com/2/status/123",
  status: 200,
  headers: {},
  bytes: Buffer.from(
    JSON.stringify({ status: { author, id: "123", ...status } }),
  ),
});

test("social links discard share parameters and use fixed origins", () => {
  for (const url of [
    "https://youtu.be/" + id + "?si=abc",
    "https://m.youtube.com/shorts/" + id,
    watch + "&list=abc",
    "https://www.youtube-nocookie.com/embed/" + id,
    "https://youtube.com/live/" + id,
  ]) {
    assert.deepEqual(socialLink(url), { kind: "youtube", id, url: watch });
  }
  for (const url of [
    "https://x.com/boat/status/123?s=20",
    "https://twitter.com/i/web/status/123",
    "https://fxtwitter.com/boat/status/123/photo/1",
    "https://x.com/i/status/123",
  ]) {
    assert.deepEqual(socialLink(url), {
      kind: "x",
      id: "123",
      url: "https://x.com/i/status/123",
    });
  }
  assert.equal(
    socialLink("https://youtube.com.example.org/watch?v=" + id),
    undefined,
  );
  assert.throws(() => socialLink("https://youtube.com/playlist?list=abc"));
  assert.throws(() => socialLink("https://x.com/i/status/abc"));
  assert.throws(() => socialLink("https://youtu.be/" + id + "/more"));
});

test("the video clock belongs to a revision, not the translation or the reader's note", async () => {
  const db = new Store(),
    c = new Collector(db, async () => assert.fail());
  let calls = 0;
  c.video = async (key) => {
    assert.equal(key, id);
    assert.equal(db.db.isTransaction, false);
    calls++;
    return transcriptPage(key, input);
  };
  const a = await c.later(
    {
      url: "https://youtu.be/" + id + "?si=private",
      saveNote: "  出張で気になった  ",
    },
    "phone",
  );
  assert.deepEqual(a.paragraphs, [
    "The ferry has just arrived.",
    "How long is the trip?",
    "About an hour.",
  ]);
  assert.deepEqual(a.video, {
    starts: [0, 14, 34],
    language: "en",
    automatic: true,
  });
  assert.equal(a.memos![0].text, "出張で気になった");
  assert.equal(a.saved, true);
  assert.equal(a.url, watch);
  assert.equal(db.find("出張").length, 0);
  assert.equal(
    db
      .one("SELECT body FROM revisions WHERE id=?", a.id)
      ?.body.includes(a.memos![0].text),
    false,
  );
  assert.equal(
    (await c.later({ url: watch, saveNote: "" }, "phone")).memos![0].text,
    a.memos![0].text,
  );
  const again = await c.later({ url: watch, saveNote: "変更" }, "laptop");
  assert.deepEqual(
    again.memos?.map((m) => m.text),
    ["変更", "出張で気になった"],
  );
  assert.equal(
    (await c.later({ url: watch, saveNote: "変更" }, "laptop")).memos?.length,
    2,
  );
  assert.equal(calls, 1);
  c.video = async (key) =>
    transcriptPage(key, { ...input, cues: [[92000, "A new trip."]] });
  const updated = await c.refreshArticle({
    id: a.id,
    revision: 1,
    action: "extract",
  });
  assert.equal(updated.memos![1].text, a.memos![0].text);
  assert.deepEqual(updated.video?.starts, [92]);
  assert.equal(db.article(a.id, 1).video?.starts.length, 3);
  c.video = async (key) => transcriptPage(key, { ...input, cues: [] });
  await assert.rejects(
    c.refreshArticle({ id: a.id, revision: 2, action: "extract" }),
    /書き起こし/,
  );
  assert.equal(db.article(a.id).revision, 2);
  db.db.close();
});

test("Japanese cues join without extra spaces, no captions uses just the description", () => {
  const ja = transcriptPage(id, {
    ...input,
    cues: [
      [0, "次は"],
      [1000, "神戸です。"],
    ],
  });
  assert.deepEqual(ja.paragraphs, ["次は神戸です。"]);
  const empty = transcriptPage(id, { ...input, cues: [] });
  assert.deepEqual(empty.paragraphs, ["Introduction"]);
  assert.deepEqual(empty.video?.starts, []);
});

test("sharing selects bilingual reading only for foreign prose, including a duplicate URL", async () => {
  const db = new Store(),
    c = new Collector(db, async () => assert.fail());
  c.post = async (id) => ({
    title: "Updates",
    paragraphs: [
      id === "1" ? "Le bateau arrive à midi." : "朝の船は定刻に到着します。",
    ],
  });
  const url = "https://x.com/i/status/1";
  const plain = await c.later({ url }, "phone");
  assert.equal(plain.reading?.parallel, undefined);
  const shared = await c.later({ url, shared: true }, "phone");
  assert.equal(shared.id, plain.id);
  assert.equal(db.article(shared.id).reading?.parallel, true);
  assert.equal(
    (await c.later({ url: "https://x.com/i/status/2", shared: true }, "phone"))
      .reading?.parallel,
    undefined,
  );
  const q = await readPost("123", async () =>
    response({
      text: "A note",
      quote: {
        id: "https://example.net",
        text: "港",
        author: { screen_name: "port" },
      },
    }),
  );
  assert.equal(q.quotedPost?.id, undefined);
  assert.equal(q.quotedPost?.handle, "port");
  assert.equal(q.paragraphs[1], "港");
});

test("X posts, quotes and X Articles retain structure and exclude controls", async () => {
  const db = new Store(),
    c = new Collector(db, async () => assert.fail());
  c.post = (key) =>
    readPost(key, async (url) => {
      assert.equal(url, "https://api.fxtwitter.com/2/status/123");
      assert.equal(db.db.isTransaction, false);
      return response({
        text: "新しい船\n\n明日から",
        quote: { id: "456", text: "就航\n\n出発します", author },
        likes: 42,
        media: {
          photos: [
            { url: "https://pbs.twimg.com/media/boat.jpg", altText: "船" },
            { url: "https://example.org/ignore.jpg" },
          ],
        },
      });
    });
  const url = "https://x.com/2test/status/123?ref=abc";
  const a = await c.later({ url }, "p");
  assert.equal(a.paragraphs.length, 3);
  assert.equal(a.paragraphs[2], "就航\n\n出発します");
  assert.deepEqual(a.quotedPost, {
    paragraph: 2,
    id: "456",
    name: "Ferry",
    handle: "ferry",
  });
  assert.equal(a.inserts?.length, 1);
  assert.equal(a.source, "X");
  const duplicate = await c.later(
    { url: "https://fixupx.com/i/status/123", saveNote: "旅先" },
    "p",
  );
  assert.equal(duplicate.id, a.id);
  assert.equal(duplicate.memos![0].text, "旅先");
  c.post = async () => ({ title: "Ferry", paragraphs: ["出港予定を更新しました"] });
  const refreshed = await c.refreshArticle({
    id: a.id,
    revision: a.revision,
    action: "extract",
  });
  assert.equal(refreshed.quotedPost, undefined);
  assert.deepEqual(db.article(a.id, a.revision).quotedPost, a.quotedPost);
  const article = {
    title: "Boat",
    content: {
      blocks: [
        { text: "Plan", type: "header-two" },
        { text: " ", type: "atomic", entityRanges: [{ key: 1 }] },
        { text: "Route", type: "unstyled" },
        { text: " ", type: "atomic", entityRanges: [{ key: 2 }] },
      ],
      entityMap: [
        {
          key: "1",
          value: { type: "MEDIA", data: { mediaItems: [{ mediaId: "7" }] } },
        },
        {
          key: "2",
          value: {
            type: "MARKDOWN",
            data: { markdown: "```js\nconst a = 1;\n```" },
          },
        },
      ],
    },
    media_entities: [
      {
        media_id: "7",
        media_info: { original_img_url: "https://pbs.twimg.com/media/a.png" },
      },
    ],
  };
  const page = await readPost("123", async () => response({ article }));
  assert.deepEqual(page.paragraphs, ["Plan", "Route", "const a = 1;"]);
  assert.deepEqual(page.headings, { 0: 2 });
  assert.deepEqual(page.codeBlocks, { 2: "js" });
  assert.equal(page.inserts?.[0].before, 1);
  await assert.rejects(
    readPost("123", async () => response({ id: "999", text: "wrong" })),
  );
  await assert.rejects(
    readPost("123", async () => ({ ...response({}), status: 404 })),
  );
  db.db.close();
});

test("memo edits replay, clear explicitly, and never silently overwrite another device", async () => {
  const db = new Store(),
    c = new Collector(db);
  c.video = async (key) => transcriptPage(key, input);
  await assert.rejects(
    c.later({ url: watch, saveNote: "長".repeat(1001) }, "p"),
  );
  const a = await c.later({ url: watch }, "p");
  const memo = { id: "one", kind: "note", text: "会議中に", createdAt: 100 };
  const op = {
    target: a.id,
    id: "save",
    field: "memo",
    value: memo,
    base: a.version,
  };
  const batch = operations.parse([
    op,
    { ...op, id: "two", value: { ...memo, text: "会議で紹介された" } },
  ]);
  for (let i = 0; i < 2; i++)
    assert.deepEqual(apply(db, "p", batch).conflicts, []);
  const parallel = operations.parse([
    { ...op, id: "add", value: { ...memo, id: "another", text: "帰りに読む" } },
  ]);
  assert.deepEqual(apply(db, "mac", parallel).conflicts, []);
  assert.deepEqual(
    db.article(a.id).memos?.map((m) => m.text),
    ["帰りに読む", "会議で紹介された"],
  );
  assert.equal(apply(db, "mac", batch.slice(0, 1)).conflicts.length, 1);
  for (const text of ["  ", "長".repeat(4001)])
    assert.throws(() =>
      operations.parse([{ ...op, value: { ...memo, text } }]),
    );
  apply(
    db,
    "p",
    operations.parse([
      { ...op, id: "clear", value: memo.id, base: db.article(a.id).version },
    ]),
  );
  assert.deepEqual(
    db.article(a.id).memos?.map((m) => m.id),
    ["another"],
  );
  assert.ok(db.article(a.id).saved);
  db.db.close();
});

test("saving a full length RSS description still fetches the actual transcript", async () => {
  const db = new Store(),
    c = new Collector(db);
  const source = {
    id: "rss",
    title: "Ferry",
    url: "https://example.org/feed",
    folder: "",
    muted: false,
    blocked: false,
    status: "正常",
    render: false,
  };
  db.put("sources", source);
  ingest(db, source, {
    title: source.title,
    items: [
      {
        guid: "a",
        title: "Boat",
        url: watch,
        paragraphs: ["Schedule".repeat(160)],
        partial: false,
        published: 1,
        tags: [],
      },
    ],
  });
  c.video = async (key) => {
    assert.ok(!db.db.isTransaction);
    return transcriptPage(key, input);
  };
  const a = await c.later({ url: watch, saveNote: "乗船予定" }, "phone");
  assert.equal(a.content, "queued");
  assert.ok(await c.expandNext());
  const full = db.article(a.id);
  assert.equal(full.memos![0].text, "乗船予定");
  assert.equal(full.sourceId, source.id);
  assert.equal(full.video?.starts.length, 3);
  db.db.close();
});
