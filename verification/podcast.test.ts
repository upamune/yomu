import { migrateChapters, withNotes } from "../services/host/chapters.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { parseFeed } from "../services/host/parse.ts";
import {
  transcript,
  normalizeCues,
  episodePage,
} from "../services/host/podcast.ts";
import { configure, apply } from "../services/host/library.ts";
import { operations } from "../packages/contracts/operations.ts";
import { prepareNext } from "../services/ai/brief.ts";
import {
  claimTranslation,
  finishTranslation,
  translationJob,
} from "../services/ai/translation-jobs.ts";
import { invoke } from "../services/ai/chat.ts";
import { episodeExcerpts } from "../services/ai/episode.ts";

const base = "https://example.test/show.xml";
const feed = (published = true) =>
  `<rss xmlns:podcast="urn:p" xmlns:psc="urn:c" xmlns:itunes="urn:itunes"><channel><title>島ラジオ</title><item><title>船旅</title><guid>one</guid><enclosure type="audio/mpeg" url="https://example.test/audio.mp3"/><itunes:duration>01:03:20</itunes:duration><psc:chapters><psc:chapter start="01:20" title="灯台"/></psc:chapters>${published ? '<podcast:transcript type="text/vtt" url="/show.vtt"/><podcast:chapters url="/chapters.json"/>' : ""}</item></channel></rss>`;
const captions =
  "WEBVTT\n\n00:00:00.000 --> 00:00:09.500\nおはようございます。\n\n00:00:30.000 --> 00:00:45.000\n船に乗ります。";
async function setup(published = true) {
  const db = new Store();
  const c = new Collector(db, async (url) => ({
    status: 200,
    url,
    headers: {},
    bytes: Buffer.from(
      url.endsWith(".vtt")
        ? captions
        : url.endsWith(".json")
          ? '{"chapters":[{"startTime":30,"title":"桟橋"}]}'
          : feed(published),
    ),
  }));
  await c.subscribe({ url: base, folder: "音声" });
  const id = db.all("articles")[0].id;
  const article = () => db.article(id);
  const edit = (field: string, value: unknown) =>
    apply(
      db,
      "client",
      operations.parse([
        { id: randomUUID(), target: id, base: article().version, field, value },
      ]),
    );
  const request = (action: string) =>
    c.refreshArticle({ id, revision: article().revision, action });
  return { db, c, article, edit, request, id };
}
test("podcast enclosures, nested chapters, duration, HTTPS and supported caption formats", () => {
  const a = parseFeed(feed(), base).items[0];
  assert.equal(a.episode?.duration, 3800);
  assert.equal(a.episode?.chapters?.[0].start, 80);
  assert.equal(a.episode?.transcriptUrl, "https://example.test/show.vtt");
  assert.equal(
    parseFeed(
      feed().replace("https://example.test/audio", "http://127.0.0.1/audio"),
      base,
    ).items[0].episode,
    undefined,
  );
  assert.equal(
    transcript("1\n00:01:02,100 --> 00:01:04,000\nHello").starts[0],
    62,
  );
  assert.deepEqual(
    transcript('{"segments":[{"startTime":20,"speaker":"海","body":"波です"}]}')
      .starts,
    [20],
  );
  assert.deepEqual(transcript("ひとつ\nふたつ").paragraphs, [
    "ひとつ",
    "ふたつ",
  ]);
  assert.throws(() => transcript('{"segments":[{"start":-5,"text":"x"}]}'));
});
test("transcript survives repoll and progress and clips keep separate clocks", async () => {
  const { db, c, article, edit, request, id } = await setup();
  edit("played", 37);
  assert.equal(article().played, 37);
  assert.throws(() => edit("played", -1));
  await request("transcribe");
  await request("transcribe");
  assert.equal(await c.transcribeNext(), true);
  assert.equal(await c.transcribeNext(), false);
  const a = article();
  assert.equal(a.revision, 2);
  assert.equal(a.played, 37);
  assert.deepEqual(a.episode?.starts, [0, 30]);
  assert.equal(a.episode?.chapters?.[0].title, "桟橋");
  edit("annotation", {
    id: "clip",
    paragraph: 1,
    revision: a.revision,
    start: 0,
    quote: a.paragraphs[1],
    seconds: 37,
    tags: ["クリップ"],
    note: "",
  });
  edit("played", 13);
  await c.refresh(a.sourceId);
  assert.equal(article().revision, 2);
  assert.equal(article().played, 13);
  assert.equal(article().highlights?.[0].seconds, 37);
  assert.equal(db.article(id, 1).episode?.starts, undefined);
});
test("saving a show fetches published text, never pays for speech automatically", async () => {
  const { article, c, edit } = await setup();
  edit("saved", true);
  await c.expandNext();
  assert.equal(article().episode?.starts?.length, 2);
  const local = await setup(false);
  local.edit("saved", true);
  assert.equal(await local.c.expandNext(), false);
  assert.equal(await local.c.transcribeNext(), false);
});
test("restart retries local recognition, blocked jobs fail closed and retain the description", async () => {
  const { db, article, c, request } = await setup(false);
  c.recognize = async () => transcript(captions);
  await request("transcribe");
  db.put("articles", { ...article(), speech: "running" });
  c.recoverPages();
  assert.equal(await c.transcribeNext(), true);
  assert.equal(article().episode?.generated, true);
  await request("transcribe");
  db.put("sources", {
    ...db.get("sources", article().sourceId)!,
    blocked: true,
  });
  await c.transcribeNext();
  assert.equal(article().speech, "failed");
  assert.deepEqual(article().paragraphs, transcript(captions).paragraphs);
});
test("episode summary uses real cue times and includes late passages", async () => {
  process.env.YOMU_MOCK = "1";
  const { db, article, c, request } = await setup();
  configure(db, {
    ai: {
      revision: 0,
      profiles: [
        { id: "t", name: "Test", provider: "mock", model: "mock-fast" },
      ],
      assignments: { default: "t" },
    },
  });
  await request("transcribe");
  await c.transcribeNext();
  await request("summary");
  await prepareNext(db, async () =>
    JSON.stringify({
      summary: "出航",
      topics: ["船"],
      questions: ["どこへ？"],
      chapters: [
        { paragraph: 1, title: "出発" },
        { paragraph: 7, title: "架空" },
      ],
      guests: ["港さん"],
      books: [],
    }),
  );
  assert.deepEqual(article().rss?.chapters, [{ start: 30, title: "出発" }]);
  const a = {
    ...article(),
    paragraphs: Array.from({ length: 500 }, (_, i) =>
      i === 461 ? "滞在先" : String(i),
    ),
  };
  const refs = episodeExcerpts(a, 8000, 80, "滞在先");
  assert.equal(refs.at(-1)?.paragraph, 499);
  assert.ok(refs.some((r) => r.paragraph === 461));
});

test("catalog sends only a submitted term to the fixed directory, filters and deduplicates candidates", async () => {
  const { searchShows } = await import("../services/host/podcast.ts");
  const results = await searchShows({ query: "島のラジオ" }, async (url) => {
    const u = new URL(url);
    assert.equal(u.origin, "https://itunes.apple.com");
    assert.equal(u.searchParams.get("term"), "島のラジオ");
    return {
      status: 200,
      url,
      headers: {},
      bytes: Buffer.from(
        JSON.stringify({
          results: [base, base, "http://localhost/"].map((feedUrl) => ({
            feedUrl,
            collectionName: "島ラジオ",
            artistName: "海",
          })),
        }),
      ),
    };
  });
  assert.deepEqual(results, {
    feeds: [{ title: "島ラジオ", url: base, headlines: ["海"] }],
    links: [],
  });
  await assert.rejects(searchShows({ query: base }));
});
test("offline playback seeks in the same batch retain the last position without a reading conflict", async () => {
  const { db, id, article } = await setup();
  const a = article();
  apply(
    db,
    "tablet",
    operations.parse(
      [120, 42].map((value) => ({
        id: randomUUID(),
        target: id,
        base: a.version,
        field: "played",
        value,
      })),
    ),
  );
  assert.equal(article().played, 42);
  assert.equal(article().position, undefined);
});

test("frequent pauses keep one start per paragraph and invalid captions fall back only on demand", async () => {
  const text = normalizeCues(
    Array.from({ length: 1200 }, (_, i) => [i * 8000, "line " + i]),
  );
  assert.equal(text.starts.length, text.paragraphs.length);
  assert.equal(text.starts[1], 24);
  assert.match(text.paragraphs.at(-1)!, /1199$/);
  const { article } = await setup();
  const bad = async (url: string) => ({
    url,
    status: 404,
    headers: {},
    bytes: Buffer.alloc(0),
  });
  await assert.rejects(episodePage(article(), bad));
  const result = await episodePage(article(), bad, async () =>
    transcript(captions),
  );
  assert.equal(result.episode.generated, true);
});

test("saving an episode page reads the publisher's timed turns and keeps speaker names without ASR", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  configure(db, {
    ai: {
      revision: 0,
      profiles: [
        { id: "t", name: "Default", provider: "mock", model: "mock-fast" },
      ],
      assignments: { default: "t" },
    },
  });
  const url = "https://example.test/ferry/";
  const html =
    '<html><article><h1>Ferry</h1><audio src="https://example.test/trip.mp3"></audio><p>Notes</p><a href="/ferry-transcript">Transcript</a></article></html>';
  const turns = Array.from({ length: 348 }, (_, i) => {
    const time = new Date(i * 28000).toISOString().slice(11, 19);
    return (
      '<div class="ts-segment"><span class="ts-name">Host</span><span class="ts-timestamp"><a>(' +
      time +
      ')</a></span><span class="ts-text">Part ' +
      i +
      ".</span></div>"
    );
  }).join("");
  const c = new Collector(db, async (href) => ({
    url: href,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      href === url
        ? html
        : "<html><!-- header --><article>" + turns + "</article></html>",
    ),
  }));
  const a = await c.later({ url, shared: true }, "phone");
  assert.equal(a.episode?.transcriptUrl, url.slice(0, -1) + "-transcript");
  assert.equal(await c.expandNext(), true);
  const b = db.article(a.id);
  assert.equal(b.episode?.generated, false);
  // A save predating link discovery only knows the episode URL and audio.
  const old = { ...a, episode: { ...a.episode!, transcriptUrl: undefined } };
  const recovered = await episodePage(
    old,
    async (href) => ({
      url: href,
      status: 200,
      headers: {},
      bytes: Buffer.from(
        href === url ? html : "<html><article>" + turns + "</article></html>",
      ),
    }),
    async () => assert.fail("unexpected recognition"),
  );
  assert.deepEqual(recovered.episode.starts, b.episode?.starts);
  assert.equal(recovered.episode.generated, false);
  assert.equal(b.episode?.starts?.length, 348);
  assert.equal(b.episode?.starts?.at(-1), 347 * 28);
  assert.equal(b.paragraphs.at(-1), "Host　Part 347.");
  assert.equal(await c.transcribeNext(), false);
  const { id } = translationJob(db, {
    action: "start",
    articleId: a.id,
    revision: b.revision,
    provider: "mock",
    model: "mock-fast",
  });
  for (let i = 0; i < b.paragraphs.length; i++) {
    const run = randomUUID();
    const part = claimTranslation(db, run);
    if (!part) break;
    assert.equal(part.id, id);
    await finishTranslation(
      db,
      id,
      run,
      (store, provider, prompt, refs, purpose) => {
        assert.equal(provider, "mock");
        return invoke(store, provider, prompt, refs, purpose);
      },
      part.start,
    );
  }
  const page = translationJob(db, { action: "poll", id });
  assert.equal(page.status, "ready");
  assert.equal(page.paragraphs.length, b.episode?.starts?.length);
  assert.match(page.paragraphs.at(-1)!, /Part 347/);
});

test("outline times in notes are seekable before and after the transcript replaces the description", async (t) => {
  const notes = [
    "OUTLINE:",
    "(00:00) – Departure",
    "(08:46) – At sea",
    "[1:01:43] Arrival",
    "🏝 Visit https://example.org/port.",
    "More at https://user:pass@example.org/",
    "1:33:89 invalid",
    "2:00:00 outside",
  ];
  const db = new Store();
  t.after(() => db.db.close());
  const xml =
    '<rss xmlns:itunes="urn:i" xmlns:podcast="urn:p"><channel><title>港</title><item><title>船旅</title><guid>boat</guid><description><![CDATA[' +
    notes.join("<br/>") +
    ']]></description><enclosure url="https://example.org/boat.mp3" type="audio/mpeg"/><itunes:duration>1:10:00</itunes:duration><podcast:transcript type="text/vtt" url="https://example.org/boat.vtt"/></item></channel></rss>';
  const c = new Collector(db, async (url) => ({
    url,
    headers: {},
    status: 200,
    bytes: Buffer.from(url.endsWith(".vtt") ? captions : xml),
  }));
  const s = await c.subscribe({ url: base });
  const [a] = db.all("articles");
  const expected = [
    { start: 0, title: "Departure" },
    { start: 526, title: "At sea" },
    { start: 3703, title: "Arrival" },
  ];
  assert.deepEqual(a.episode?.chapters, expected);
  assert.equal(Object.values(a.episode?.noteLinks ?? {}).flat().length, 4);
  await c.refreshArticle({ id: a.id, revision: a.revision, action: "expand" });
  await c.expandNext();
  const full = db.article(a.id);
  assert.deepEqual(full.episode?.starts, [0, 30]);
  const desc = full.episode!.description!;
  const links = full.episode!.noteLinks![0];
  assert.deepEqual(
    links.map((l) => desc.slice(l.start, l.end)),
    ["00:00", "08:46", "1:01:43", "https://example.org/port"],
  );
  assert.deepEqual(
    links.map((l) => l.seconds),
    [0, 526, 3703, undefined],
  );
  assert.deepEqual(full.episode?.chapters, expected);
  await c.refresh(s.id);
  assert.equal(db.article(a.id).revision, full.revision);
  const manual = [{ start: 15, title: "Official" }];
  assert.deepEqual(
    withNotes({ audio: "a", chapters: manual }, notes).chapters,
    manual,
  );
  assert.equal(
    withNotes({ audio: "a" }, ["Detour at 09:20", "10:00 only one"]).chapters,
    undefined,
  );
});
test("backfilling a long outline moves the sync cursor only once and preserves progress and the current transcript", async (t) => {
  const { db, article, id } = await setup(false);
  t.after(() => db.db.close());
  const old = article();
  const description = Array.from(
    { length: 18 },
    (_, i) => `(${i}:00) – Port ${i}`,
  ).join("\n\n");
  db.put("articles", {
    ...old,
    played: 163,
    episode: { audio: old.episode!.audio, starts: [0], description },
  });
  db.run("DELETE FROM config WHERE key='episodeNotes'");
  const cursor = db.changes(0).cursor;
  migrateChapters(db);
  const next = db.changes(cursor);
  assert.equal(next.articles.length, 1);
  assert.equal(next.articles[0].episode?.chapters?.length, 18);
  assert.equal(db.article(id).played, 163);
  assert.equal(db.article(id).revision, old.revision);
  assert.deepEqual(db.article(id).paragraphs, old.paragraphs);
  migrateChapters(db);
  assert.equal(db.changes(next.cursor).articles.length, 0);
});

test("playback checkpoints across uploads follow the device, including rewind, completion and retry", async () => {
  const { db, article, id } = await setup();
  const base = article().version;
  const at = (value: number, version = base) =>
    operations.parse([
      { id: randomUUID(), field: "played", value, target: id, base: version },
    ]);
  const forward = at(226);
  const rewind = at(46);
  const send = (ops: ReturnType<typeof at>, device = "web") =>
    apply(db, device, ops).conflicts;
  assert.deepEqual(send(forward), []);
  // A second checkpoint was queued before the first response reached the player.
  assert.deepEqual(send(rewind), []);
  assert.deepEqual(send(forward), []);
  assert.equal(article().played, 46);
  assert.deepEqual(send(at(0)), []);
  assert.equal(article().played, 0);
  const other = at(100, article().version);
  assert.deepEqual(send(other, "phone"), []);
  const stale = at(0);
  assert.deepEqual(send(stale), stale);
  assert.deepEqual(send(stale), stale);
  assert.deepEqual(send(at(100)), []);
  assert.equal(article().played, 100);
  assert.deepEqual(send(at(120, article().version)), []);
  const first = [
    { id: randomUUID(), target: id, field: "tags", value: ["a"], base },
  ];
  const second = [{ ...first[0], id: randomUUID(), value: ["b"] }];
  assert.deepEqual(send(operations.parse(first)), []);
  assert.deepEqual(send(operations.parse(second)), second);
});

test("JSON and VTT keep named turns separate even a second apart", () => {
  const json = JSON.stringify([
    { start: 0, speaker: "Ada", body: "Here." },
    { start: 1, speaker: "Lin", body: "Yes." },
  ]);
  const vtt =
    "WEBVTT\n\n00:00.000 --> 00:01.000\n<v Ada>Here.</v>\n\n00:01.000 --> 00:02.000\n<v Lin>Yes.</v>";
  for (const input of [json, vtt]) {
    assert.deepEqual(transcript(input), {
      starts: [0, 1],
      paragraphs: ["Ada　Here.", "Lin　Yes."],
    });
  }
});

test("upgrading existing playback clocks keeps their version and does not invent a device", () => {
  const dir = mkdtempSync(join(tmpdir(), "yomu-clocks-"));
  const path = join(dir, "test.sqlite");
  const key = Buffer.alloc(32);
  try {
    const old = new DatabaseSync(path);
    old.exec(
      "CREATE TABLE clocks(id TEXT,field TEXT,version INTEGER,PRIMARY KEY(id,field)); INSERT INTO clocks VALUES('episode','played',37)",
    );
    old.close();
    for (let i = 0; i < 2; i++) {
      const db = new Store(path, key);
      const row = db.one(
        "SELECT version,writer FROM clocks WHERE id='episode'",
      );
      assert.equal(row?.version, 37);
      assert.equal(row.writer, null);
      db.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
