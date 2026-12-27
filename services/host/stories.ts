import type { Article } from "../../packages/contracts/api.ts";
import { normalize, digest, Store } from "./store.ts";

function headline(title: string) {
  const chars = Array.from(normalize(title).replace(/[^\p{L}\p{N}]+/gu, ""));
  const grams = new Set<string>();
  for (let i = 1; i < chars.length; i++) grams.add(chars[i - 1] + chars[i]);
  return grams;
}

// Only group for display. A matched headline never merges the article,
// read state, permissions or revision history of two different publishers.
// One sorted window per feed. Only compare the nearest 500 eligible
// headlines, just as for a single article. Compute each peer's grams once.
export function assignStories(db: Store, articles: Article[]) {
  if (!articles.length) return;
  const span = 7 * 86400000;
  const dates = articles.map((a) => a.published);
  const peers = db.rows<{
    title: string;
    url: string;
    story: string;
    published: number;
    grams?: Set<string>;
  }>(
    "SELECT title,url,story,published FROM headlines WHERE published BETWEEN ? AND ? AND source<>? ORDER BY published DESC,id",
    Math.min(...dates) - span,
    Math.max(...dates) + span,
    articles[0].sourceId,
  );
  let start = 0;
  for (const article of articles.toSorted(
    (a, b) => b.published - a.published,
  )) {
    while (
      start < peers.length &&
      peers[start].published > article.published + span
    )
      start++;
    const left = headline(article.title);
    let group = digest("story:" + article.id),
      best = 0;
    for (let i = start; i < Math.min(peers.length, start + 500); i++) {
      const peer = peers[i];
      if (peer.published < article.published - span) break;
      if (article.url && peer.url === article.url) {
        group = peer.story;
        break;
      }
      if (left.size < 7) continue;
      const right = (peer.grams ??= headline(peer.title));
      if (2 * Math.min(left.size, right.size) < 0.8 * (left.size + right.size))
        continue;
      let matches = 0;
      for (const gram of left) if (right.has(gram)) matches++;
      const score = (2 * matches) / (left.size + right.size);
      if (score >= 0.8 && score > best) {
        group = peer.story;
        best = score;
      }
    }
    article.storyId = group;
    db.run(
      "REPLACE INTO headlines VALUES(?,?,?,?,?,?)",
      article.id,
      article.sourceId,
      article.published,
      article.title,
      article.url,
      group,
    );
  }
}
