import type { Article, Citation } from "../../packages/contracts/api.ts";

// Sample the whole timeline, leaving room for passages relevant to a question.
export function episodeExcerpts(
  a: Article,
  budget: number,
  limit: number,
  question = "",
): Citation[] {
  const n = a.paragraphs.length;
  const count = Math.min(n, limit, budget);
  if (count <= 0) return [];
  const indices = new Set<number>();
  const terms = question
    ? Array.from(
        new Intl.Segmenter("ja", { granularity: "word" }).segment(
          question.toLowerCase(),
        ),
      )
        .filter((x) => x.isWordLike && x.segment.length >= 2)
        .slice(0, 24)
        .map((x) => x.segment)
    : [];
  if (terms.length && count < n) {
    const scores = a.paragraphs.map((s, i) => {
      const text = s.toLowerCase();
      return {
        i,
        score: terms.reduce(
          (sum, term) => sum + (text.includes(term) ? term.length : 0),
          0,
        ),
      };
    });
    for (const { i, score } of scores
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.floor(count / 2)))
      if (score) indices.add(i);
  }
  const slots = count - indices.size;
  for (let i = 0; i < slots; i++)
    indices.add(Math.round((i * (n - 1)) / Math.max(1, slots - 1)));
  const selected = [...indices].sort((a, b) => a - b);
  const cap = Math.min(1500, Math.floor(budget / selected.length));
  return selected.flatMap((paragraph) => {
    const quote = a.paragraphs[paragraph].slice(0, cap).trim();
    return quote
      ? [{ articleId: a.id, revision: a.revision, paragraph, quote }]
      : [];
  });
}
