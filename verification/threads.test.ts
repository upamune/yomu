import test from "node:test";
import assert from "node:assert/strict";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";
import { socialLink } from "../services/host/social.ts";
import { isThreadsImage } from "../services/host/threads.ts";

process.env.YOMU_MOCK = "1";
const permalink = "https://www.threads.com/@harbor.news/post/Ab_4-2";
const share = "https://www.threads.com/share/aB-123";
const api = "https://api.microlink.io/?";
const data = {
  url: permalink + "?xmt=discard",
  publisher: "Threads",
  title: "港だより (@harbor.news) on Threads",
  description: "出航します。\n港で会いましょう。\n\n次は明日。",
  image: { url: "https://scontent.cdninstagram.com/boat.jpg?expires=soon" },
};
const preview = (body: unknown, status = 200) => ({
  url: api,
  status,
  headers: {},
  bytes: Buffer.from(JSON.stringify({ status: "success", data: body })),
});

test("Threads shares resolve to one saved permalink with a stable inline photo and no tracking parameters", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const collector = new Collector(db, async () =>
    assert.fail("unexpected site request"),
  );
  const calls: string[] = [];
  collector.threadsApi = async (url) => {
    assert.equal(db.db.isTransaction, false);
    calls.push(url);
    if (url.endsWith("&embed=image.url"))
      return {
        url,
        status: 200,
        headers: { "content-type": "image/jpeg" },
        bytes: Buffer.from("photo"),
      };
    return preview(data);
  };
  const item = await collector.later(
    {
      url: share + "/?xmt=discard#fragment",
      shared: true,
      saveNote: "待ち合わせ",
    },
    "p",
  );
  assert.equal(item.url, permalink);
  assert.equal(item.source, "Threads");
  assert.equal(item.title, "港だより (@harbor.news)");
  assert.equal(item.author, item.title);
  assert.deepEqual(item.paragraphs, [
    "出航します。\n港で会いましょう。",
    "次は明日。",
  ]);
  const image =
    api + new URLSearchParams({ url: permalink, embed: "image.url" });
  assert.equal(item.image, image);
  assert.deepEqual(item.inserts, [
    { kind: "photo", before: 2, url: image, label: "", caption: "" },
  ]);
  assert.equal((await collector.fetchImage(image)).bytes.toString(), "photo");
  const oldDomain = permalink.replace(
    "www.threads.com/@harbor",
    "threads.net/@Harbor",
  );
  assert.equal(
    (await collector.later({ url: oldDomain + "?xmt=discard" }, "p")).id,
    item.id,
  );
  assert.deepEqual(calls, [api + new URLSearchParams({ url: share }), image]);
  assert.equal((await collector.later({ url: share }, "p")).id, item.id);
  const refreshed = await collector.refreshArticle({
    id: item.id,
    revision: item.revision,
    action: "extract",
  });
  assert.equal(refreshed.revision, item.revision);
  assert.equal(calls.at(-1), api + new URLSearchParams({ url: permalink }));
});

test("Threads accepts only public post routes, never generic URLs or custom preview options", () => {
  const base = "https://www.threads.com";
  for (const route of [
    "/",
    "/@someone",
    "/login",
    "/share/id/more",
    "/share/x%2Fy",
    "/@user/post/",
  ]) {
    assert.throws(() => socialLink(base + route), /Threads/);
    assert.equal(socialLink(base + route, false), undefined);
  }
  assert.equal(socialLink(base + ".example.org/share/aB-123"), undefined);
  assert.equal(
    socialLink("https://threads.net/t/Ab_4-2")?.url,
    base + "/t/Ab_4-2",
  );
  for (const url of [
    share,
    permalink + "?secret=value",
    permalink + "/more",
    permalink.replace("www.", "user@"),
    "https://example.org/post/Ab_4-2",
  ]) {
    assert.equal(
      isThreadsImage(api + new URLSearchParams({ url, embed: "image.url" })),
      false,
    );
  }
  assert.equal(
    isThreadsImage(
      api +
        new URLSearchParams({
          url: permalink,
          embed: "image.url",
          extra: "no",
        }),
    ),
    false,
  );
});

test("Threads rejects login walls, wrong authors or codes, and malformed or empty previews without saving", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  const collector = new Collector(db, async () => assert.fail());
  for (const response of [
    preview({ ...data, url: "https://www.threads.com/login" }),
    preview({
      ...data,
      url: permalink.replace("threads.com", "threads.com.example.org"),
    }),
    preview({ ...data, url: permalink + "x" }),
    preview({ ...data, url: permalink.replace("harbor", "other") }),
    preview({ ...data, publisher: "Other" }),
    preview({
      ...data,
      description: "",
      image: { url: "https://example.org/photo.jpg" },
    }),
    { ...preview(data), bytes: Buffer.from("invalid") },
    preview(data, 429),
  ]) {
    collector.threadsApi = async () => response;
    await assert.rejects(collector.later({ url: permalink }, "p"), /Threads/);
  }
  assert.equal(db.one("SELECT COUNT(*) AS count FROM headlines")?.count, 0);
  collector.threadsApi = async () => preview({ ...data, image: null });
  const text = await collector.later({ url: permalink }, "p");
  assert.equal(text.image, undefined);
  assert.equal(text.inserts, undefined);
});
