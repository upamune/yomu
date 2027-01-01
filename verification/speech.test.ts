import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { recognizeChunks, speechCheckpoint } from "../services/host/speech.ts";

const sample = Buffer.alloc(120 * 32000);
async function* input() {
  yield sample.subarray(0, 1500);
  yield sample.subarray(1500);
  yield Buffer.alloc(32000, 1);
}
test("an interrupted speech worker resumes a disk-backed checkpoint at a deterministic audio boundary", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yomu-speech-"));
  const path = join(dir, "test.sqlite");
  let db = new Store(path);
  t.after(() => {
    if (db.db.isOpen) db.db.close();
    rmSync(dir, { recursive: true });
  });
  const c = new Collector(db, async (url) => ({
    url,
    headers: {},
    status: 200,
    bytes: Buffer.from(
      '<rss><channel><title>旅</title><item><guid>1</guid><title>船</title><enclosure type="audio/mpeg" url="https://example.test/1.mp3"/></item></channel></rss>',
    ),
  }));
  await c.subscribe({ url: "https://example.test/feed" });
  const [a] = db.all("articles");
  const job = { ...a, speech: "running" as const };
  db.put("articles", job);
  const checkpoint = speechCheckpoint(db, job, () => true);
  let calls = 0;
  await assert.rejects(
    recognizeChunks(input(), checkpoint, async (pcm) => {
      assert.equal(db.db.isTransaction, false);
      if (calls++) throw Error("interrupted");
      assert.equal(pcm.length, sample.length);
      return [[0, "出発します"]];
    }),
    /interrupted/,
  );
  assert.equal(db.article(a.id).speechSeconds, 120);
  assert.equal(db.article(a.id).revision, 1);
  assert.ok(
    !db.one("SELECT cues FROM speech_parts")!.cues.includes("出発します"),
  );
  const key = db.key;
  db.db.close();
  db = new Store(path, Buffer.from(key));
  const recovered = new Collector(db);
  recovered.recoverPages();
  recovered.recognize = async (_url, _fetch, parts) =>
    recognizeChunks(input(), parts, async (pcm) => {
      calls++;
      assert.equal(pcm.length, 32000);
      return [[0, "到着しました"]];
    });
  assert.equal(db.article(a.id).speech, "queued");
  await recovered.transcribeNext();
  assert.equal(calls, 3);
  const final = db.article(a.id);
  assert.equal(final.speech, undefined);
  assert.equal(final.speechSeconds, undefined);
  assert.deepEqual(final.episode?.starts, [0, 120]);
  assert.deepEqual(final.paragraphs, ["出発します", "到着しました"]);
  assert.equal(db.one("SELECT 1 FROM speech_parts"), undefined);
  assert.throws(
    () => speechCheckpoint(db, job, () => true).commit(0, 120000, "old", []),
    /無効/,
  );
});

test("a four-hour episode is timestamped without buffering the full decoded audio", async () => {
  async function* audio() {
    for (let i = 0; i < 120; i++) yield sample;
  }
  let n = 0;
  const result = await recognizeChunks(audio(), undefined, async () => [
    [0, "Part " + ++n],
  ]);
  assert.equal(result.starts.at(-1), 4 * 3600 - 120);
  assert.equal(result.paragraphs.length, 120);
});
