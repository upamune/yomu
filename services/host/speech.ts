import { spawn } from "node:child_process";
import { once } from "node:events";
import { open, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { fetchSite } from "./net.ts";
import { normalizeCues, timedText } from "./podcast.ts";
import { need } from "./store.ts";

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
// Feed a bounded, unlinked file to the decoder. Neither subprocess gets a URL,
// server credentials, an AI token, or a path derived from the subscription.
export async function recognizeSpeech(url: string, fetch = fetchSite) {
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
        timeout: 10800000,
        killSignal: "SIGKILL",
      },
    );
    const done = once(ff, "close").catch(() => [-1]);
    const stream = file.createReadStream({ start: 0, autoClose: false });
    ff.stdin.on("error", () => {});
    stream.on("error", () => ff.kill("SIGKILL")).pipe(ff.stdin);
    const cues: [number, string][] = [];
    let offset = 0,
      length = 0,
      chunks: Buffer[] = [];
    async function flush() {
      if (!length) return;
      const segments = await recognize(Buffer.concat(chunks));
      for (const [ms, text] of segments) cues.push([ms + offset, text]);
      need(cues.length <= 50000);
      offset += (length * 1000) / bytesPerSecond;
      length = 0;
      chunks = [];
    }
    try {
      for await (const chunk of ff.stdout) {
        chunks.push(chunk);
        length += chunk.length;
        need(
          offset + (length * 1000) / bytesPerSecond <= 10800000,
          "音声が3時間を超えました",
          413,
        );
        if (length >= 240 * bytesPerSecond) await flush();
      }
      need((await done)[0] === 0);
      await flush();
      return normalizeCues(cues);
    } finally {
      stream.destroy();
      if (ff.exitCode === null) ff.kill("SIGKILL");
    }
  } finally {
    await file.close();
  }
}
