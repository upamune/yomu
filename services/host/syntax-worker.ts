import { parentPort } from "node:worker_threads";
import { tokenize } from "@tanstack/highlight";
import palette from "../../packages/design/syntax.json" with { type: "json" };
import type { SyntaxSpan } from "../../packages/contracts/api.ts";
import type { Snippet } from "./syntax.ts";

const tones = new Map<string, number>();
for (const [id, { classes }] of palette.entries()) {
  for (const name of classes) tones.set(name, id);
}

function spans({ lang, text }: Snippet, limit: number): SyntaxSpan[] {
  const result: SyntaxSpan[] = [];
  let offset = 0;
  for (const { className, value } of tokenize(text, { lang }).tokens) {
    // Unstyled tokens also count towards the original UTF-16 offsets.
    const start = offset;
    offset += value.length;
    if (!className) continue;
    const tone = tones.get(className);
    if (tone === undefined || !value.trim()) continue;
    result.push([start, offset, tone]);
    if (result.length === limit) break;
  }
  return result;
}

parentPort!.on("message", (batch: Snippet[]) => {
  let remaining = 12000;
  const results = batch.map((block) => {
    if (!remaining) return [];
    try {
      const ranges = spans(block, Math.min(2048, remaining));
      remaining -= ranges.length;
      return ranges;
    } catch {
      // A failed tokenizer should leave only this block uncoloured.
      return [];
    }
  });
  parentPort!.postMessage(results);
});
