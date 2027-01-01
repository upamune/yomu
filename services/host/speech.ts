import { spawn } from "node:child_process";
import { once } from "node:events";
import { open, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { fetchSite } from "./net.ts";
import { normalizeCues, timedText } from "./podcast.ts";
import { need, type Store } from "./store.ts";
import type { Article } from "../../packages/contracts/api.ts";

const rate = 16000,
  bytesPerSecond = rate * 2;
function wav(pcm: Buffer) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(bytesPerSecond, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
const env = () => ({
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  OMP_NUM_THREADS: "2",
});
async function recognize(pcm: Buffer) {
  const child = spawn(
    process.env.YOMU_WHISPER_CLI || "whisper-cli",
    [
      "-m",
      need(process.env.YOMU_WHISPER_MODEL),
      "-t",
      "2",
      "-l",
      "auto",
      "-f",
      "-",
      "-osrt",
      "-of",
      "-",
      "-np",
      "-ng",
    ],
    {
      env: env(),
      timeout: 900000,
      killSignal: "SIGKILL",
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const done = once(child, "close").catch(() => [-1]);
  child.stdin.on("error", () => {});
  child.stdin.end(wav(pcm));
  try {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const buf of child.stdout) {
      size += buf.length;
      need(size <= 1024 * 1024);
      parts.push(buf);
    }
    need((await done)[0] === 0);
    return timedText(Buffer.concat(parts).toString());
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}
type Cues = [number, string][];
export function speechCheckpoint(
  db: Store,
  job: Article,
  allowed: () => unknown,
) {
  const current = () => {
    const a = db.article(job.id);
    need(
      a.revision === job.revision && a.speech === "running" && allowed(),
      "書き起こしが無効になりました",
      409,
    );
    return a;
  };
  return {
    read(start: number, signature: string): Cues | undefined {
      current();
      const row = db.one(
        "SELECT cues FROM speech_parts WHERE article=? AND revision=? AND start=? AND signature=?",
        job.id,
        job.revision,
        start,
        signature,
      );
      if (row) return JSON.parse(db.open(row.cues));
    },
    commit(start: number, end: number, signature: string, cues: Cues) {
      db.atomic(() => {
        const a = current();
        db.run(
          "INSERT OR REPLACE INTO speech_parts VALUES(?,?,?,?,?)",
          job.id,
          job.revision,
          start,
          signature,
          db.seal(JSON.stringify(cues)),
        );
        a.speechSeconds = Math.floor(end / 1000);
        db.put("articles", a);
      });
    },
  };
}
type Checkpoint = ReturnType<typeof speechCheckpoint>;

// Split by sample count, independent of pipe read sizes. Re-decode after a
// restart and reuse only identical audio, including after a dynamic ad splice.
export async function recognizeChunks(
  stream: AsyncIterable<Buffer>,
  checkpoint?: Checkpoint,
  infer = recognize,
) {
  const pcm = Buffer.alloc(120 * bytesPerSecond);
  const cues: Cues = [];
  let start = 0,
    used = 0,
    bytes = 0;
  async function flush() {
    const part = pcm.subarray(0, used);
    const end = start + (used * 1000) / bytesPerSecond;
    need(end <= 8 * 3600_000, "音声が8時間を超えました", 413);
    const signature = createHash("sha256").update(part).digest("hex");
    const cached = checkpoint?.read(start, signature);
    const result = cached ?? (await infer(part));
    for (const [ms, text] of result) {
      need(Number.isFinite(ms) && ms >= 0 && ms < end - start + 1000);
      bytes += Buffer.byteLength(text);
      need(
        cues.length < 50000 && bytes <= 1024 * 1024,
        "書き起こしが長すぎます",
        413,
      );
      cues.push([start + ms, text]);
    }
    if (!cached) checkpoint?.commit(start, end, signature, result);
    start = end;
    used = 0;
  }
  for await (const chunk of stream) {
    let offset = 0;
    while (offset < chunk.length) {
      const count = chunk.copy(pcm, used, offset);
      offset += count;
      used += count;
      if (used === pcm.length) await flush();
    }
  }
  if (used) await flush();
  return normalizeCues(cues);
}
// Feed a bounded, unlinked file to the decoder. Neither subprocess gets a URL,
// server credentials, an AI token, or a path derived from the subscription.
export async function recognizeSpeech(
  url: string,
  fetch = fetchSite,
  checkpoint?: Checkpoint,
) {
  need(process.env.YOMU_WHISPER_MODEL, "音声認識を設定してください");
  const path = join(
    process.env.YOMU_DB ? dirname(process.env.YOMU_DB) : tmpdir(),
    ".audio-" + randomUUID(),
  );
  const file = await open(path, "wx+", 0o600);
  try {
    await unlink(path);
    const response = await fetch(url, {
      kind: "audio",
      write: (chunk) => file.writeFile(chunk),
    });
    need(response.status === 200);
    const ff = spawn(
      process.env.YOMU_FFMPEG || "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-threads",
        "1",
        "-protocol_whitelist",
        "pipe",
        "-format_whitelist",
        "mp3,mov,ogg,aac,flac,wav,matroska,webm",
        "-i",
        "pipe:0",
        "-vn",
        "-sn",
        "-ar",
        String(rate),
        "-ac",
        "1",
        "-f",
        "s16le",
        "pipe:1",
      ],
      {
        env: env(),
        stdio: ["pipe", "pipe", "ignore"],
        timeout: 12 * 3600_000,
        killSignal: "SIGKILL",
      },
    );
    const done = once(ff, "close").catch(() => [-1]);
    const stream = file.createReadStream({ start: 0, autoClose: false });
    ff.stdin.on("error", () => {});
    stream.on("error", () => ff.kill("SIGKILL")).pipe(ff.stdin);
    try {
      const result = await recognizeChunks(ff.stdout, checkpoint);
      need((await done)[0] === 0);
      return result;
    } finally {
      stream.destroy();
      if (ff.exitCode === null) ff.kill("SIGKILL");
    }
  } finally {
    await file.close();
  }
}
