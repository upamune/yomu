import { Worker } from "node:worker_threads";
import type { Article, SyntaxSpan } from "../../packages/contracts/api.ts";

export type Snippet = { lang: string; text: string };
type Body = Pick<Article, "paragraphs" | "codeBlocks" | "syntax">;

// A malformed grammar or an expensive line must not stall the collector.
// Reuse one WASM instance during a poll, then return its memory while idle.
let worker: Worker | undefined;
let idle: NodeJS.Timeout | undefined;
let tail = Promise.resolve();
function dispose() {
  if (worker) void worker.terminate();
  worker = undefined;
}

function parse(batch: Snippet[]) {
  clearTimeout(idle);
  const thread = (worker ??= new Worker(
    new URL("./syntax-worker.ts", import.meta.url),
    {
      resourceLimits: { maxOldGenerationSizeMb: 96 },
    },
  ));
  return new Promise<SyntaxSpan[][]>((resolve) => {
    const timeout = setTimeout(stop, 2500);
    function finish(results: SyntaxSpan[][]) {
      clearTimeout(timeout);
      thread.off("message", finish);
      thread.off("error", stop);
      thread.off("exit", stop);
      thread.unref();
      if (worker === thread) idle = setTimeout(dispose, 30000).unref();
      resolve(results);
    }
    function stop() {
      dispose();
      finish([]);
    }
    thread.once("error", stop);
    thread.once("exit", stop);
    thread.once("message", finish);
    thread.ref();
    thread.postMessage(batch);
  });
}

// Feeds often strip the language class. Prefer explicit labels and leave
// ambiguous snippets (including terminal output) in the normal text colour.
function language(label: string, text: string) {
  if (label) return label.toLowerCase();
  const start = text.trimStart();
  if (/^(?:curl |\$ |#!\/(?:usr\/bin\/env |bin\/)(?:ba|z)?sh\b)/.test(start))
    return "shell";
  if (/^(?:#!.*\bpython\d?\b|(?:async )?def \w+\([^)\n]*\).*:)/.test(start))
    return "python";
  if (/^(?:pub )?(?:async )?fn \w+\(/.test(start)) return "rust";
  if (/^package \w+\s+(?:import|func)\b/.test(start)) return "go";
  if (/^(?:export )?(?:const|let|var) [\w$]+(?:\s*:[^=\n]+)?\s*=/.test(start))
    return "typescript";
  if (/^\{\s*"[^"\n]+"\s*:/.test(start)) return "json";
  return "";
}

export async function highlightCode(items: Body[]) {
  const batch: Snippet[] = [];
  const targets: [Body, string][] = [];
  let remaining = 256 * 1024;
  for (const item of items) {
    if (!item.codeBlocks || item.syntax) continue;
    for (const [index, label] of Object.entries(item.codeBlocks)) {
      const text = item.paragraphs[Number(index)];
      if (batch.length >= 256 || !text || text.length > remaining) continue;
      const lang = language(label, text);
      if (!lang) continue;
      batch.push({ lang, text });
      targets.push([item, index]);
      remaining -= text.length;
    }
  }
  if (!batch.length) return;
  const pending = tail.then(() => parse(batch)).catch(() => []);
  tail = pending.then(() => {});
  const results = await pending;
  results.forEach((tokens, i) => {
    if (!tokens.length) return;
    const [item, index] = targets[i];
    (item.syntax ??= {})[index] = tokens;
  });
}
