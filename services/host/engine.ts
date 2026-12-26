import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { z } from "zod";

export function engine<T>(
  kind: "xml" | "score" | "rules",
  data: unknown,
  schema: z.ZodType<T>,
): T {
  const payload = kind === "xml" ? String(data) : JSON.stringify(data);
  const id = randomUUID();
  const socket = process.env.ENGINE_SOCKET;
  if (process.env.NODE_ENV === "production" && !socket)
    throw Error("engine isolation required");
  const input = JSON.stringify({
    version: 1,
    id,
    kind,
    size: Buffer.byteLength(payload),
    payload,
  });
  const run = spawnSync(
    socket ? "socat" : ".local/yomu-engine",
    socket ? ["-", "UNIX-CONNECT:" + socket] : [],
    {
      input,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin" },
      timeout: 8000,
      maxBuffer: 32 * 1024 * 1024,
      killSignal: "SIGKILL",
    },
  );
  if (run.status !== 0 || !run.stdout) throw Error("engine rejected input");
  const frame = JSON.parse(run.stdout);
  if (
    frame.version !== 1 ||
    frame.id !== id ||
    frame.kind !== kind ||
    typeof frame.payload !== "string" ||
    Buffer.byteLength(frame.payload) !== frame.size
  )
    throw Error("invalid engine reply");
  return schema.parse(JSON.parse(frame.payload));
}
export type Rule = {
  op: "resolve" | "merge" | "window" | "revision" | "next";
  low?: number;
  high?: number;
  key?: number;
  left?: string;
  right?: string;
};
export function rules(batch: Rule[]) {
  if (!batch.length) return [];
  return engine(
    "rules",
    batch.map((r) => ({ low: 0, high: 0, key: 0, left: "", right: "", ...r })),
    z.array(z.string().max(20)).length(batch.length),
  );
}
