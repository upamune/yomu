import { parentPort } from "node:worker_threads";
import { createHighlighterCore } from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import { bundledLanguages } from "shiki/langs";
import palette from "../../packages/design/syntax.json" with { type: "json" };
import type { SyntaxSpan } from "../../packages/contracts/api.ts";
import type { Snippet } from "./syntax.ts";

const theme = "yomu";
const highlighter = await createHighlighterCore({
  engine: createOnigurumaEngine(import("shiki/wasm")),
  themes: [
    {
      name: theme,
      type: "light",
      colors: {
        "editor.foreground": "#211F1E",
        "editor.background": "#F9F8F6",
      },
      settings: palette.map(({ scope, light }) => ({
        scope,
        settings: { foreground: light },
      })),
    },
  ],
  langs: [],
});
const tones = new Map(palette.map(({ light }, id) => [light, id]));

async function spans({ lang, text }: Snippet): Promise<SyntaxSpan[]> {
  if (!Object.hasOwn(bundledLanguages, lang)) return [];
  if (!highlighter.getLoadedLanguages().includes(lang)) {
    await highlighter.loadLanguage(
      bundledLanguages[lang as keyof typeof bundledLanguages],
    );
  }
  const lines = highlighter.codeToTokensBase(text, { lang, theme });
  const result: SyntaxSpan[] = [];
  for (const line of lines) {
    for (const { color, content, offset } of line) {
      const tone = color && tones.get(color.toUpperCase());
      if (typeof tone !== "number" || !content.trim()) continue;
      result.push([offset, offset + content.length, tone]);
      if (result.length === 2048) return result;
    }
  }
  return result;
}

parentPort!.on("message", async (batch: Snippet[]) => {
  const results: SyntaxSpan[][] = [];
  let remaining = 12000;
  for (const block of batch) {
    const ranges =
      remaining > 0
        ? (await spans(block).catch(() => [])).slice(0, remaining)
        : [];
    results.push(ranges);
    remaining -= ranges.length;
  }
  parentPort!.postMessage(results);
});
