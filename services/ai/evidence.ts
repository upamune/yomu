import { z } from "zod";
import type { Article, Citation } from "../../packages/contracts/api.ts";
import { normalize, type Store } from "../host/store.ts";

export const evidenceInput = z.strictObject({
  question: z.string().trim().min(1).max(6000),
});
const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
const stop = new Set(
  "これ それ あれ いつ どこ どう どんな です ます たら から まで について 教え ください する こと ある いる 何 だった the for and what are was that how why who from does can which when where this about".split(
    " ",
  ),
);
function terms(question: string) {
  const tokens = new Set<string>();
  for (const { segment, isWordLike } of segmenter.segment(
    normalize(question),
  )) {
    if (
      isWordLike &&
      (segment.length >= 2 || /^\p{Script=Han}$/u.test(segment)) &&
      !stop.has(segment)
    )
      tokens.add(segment);
  }
  return [...tokens].sort((a, b) => b.length - a.length).slice(0, 10);
}

function passage(a: Article, words: string[]) {
  let score = 0;
  let citation: Citation | undefined;
  for (const [paragraph, text] of a.paragraphs.entries()) {
    const body = normalize(text);
    const hits = words.filter((w) => body.includes(w));
    if (!hits.length) continue;
    const start = Math.max(0, body.indexOf(hits[0]) - 100);
    const quote = text.slice(start, start + 460).trim();
    const sample = normalize(quote);
    const weight = hits.reduce(
      (sum, w) => sum + (sample.includes(w) ? w.length : 0),
      0,
    );
    if (weight > score) {
      score = weight;
      citation = { articleId: a.id, revision: a.revision, paragraph, quote };
    }
  }
  return citation ? [{ citation, score }] : [];
}

export function findEvidence(db: Store, input: unknown) {
  const words = terms(evidenceInput.parse(input).question);
  if (!words.length) return { citations: [] };
  const long = words.filter((w) => Array.from(w).length >= 3);
  const short = words.filter((w) => Array.from(w).length < 3);
  // Trigram search cannot match two-character Japanese terms. Union the short
  // terms in one scan instead of fetching each article or source in a loop.
  const ids: string[] = [],
    args: string[] = [];
  if (long.length) {
    ids.push("SELECT id FROM search WHERE search MATCH ?");
    args.push(
      long.map((w) => '"' + w.replaceAll('"', '""') + '"').join(" OR "),
    );
  }
  if (short.length) {
    ids.push(
      "SELECT id FROM search WHERE " +
        short.map(() => "instr(body,?)>0").join(" OR "),
    );
    args.push(...short);
  }
  const results = db.rows<{ body: string }>(
    `
 SELECT a.body FROM (${ids.join(" UNION ")}) hit
 JOIN library a ON a.kind='articles' AND a.id=hit.id
 JOIN library s ON s.kind='sources' AND s.id=json_extract(a.body,'$.sourceId')
 WHERE NOT json_extract(s.body,'$.blocked') AND NOT json_extract(s.body,'$.muted')
 AND instr(json_extract(s.body,'$.url'),'…')=0 AND json_extract(s.body,'$.status')!='停止'
 AND NOT json_extract(a.body,'$.muted') AND json_extract(a.body,'$.duplicateOf') IS NULL
 ORDER BY json_extract(a.body,'$.published') DESC,a.id LIMIT 160`,
    ...args,
  );
  return {
    citations: results
      .flatMap((r) => passage(JSON.parse(r.body), words))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((r) => r.citation),
  };
}
