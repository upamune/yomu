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
export function story(db: Store, article: Article) {
  const span = 7 * 86400000;
  const peers = db.rows(
    "SELECT title,url,story FROM headlines WHERE published BETWEEN ? AND ? AND source<>? ORDER BY published DESC,id LIMIT 500",
    article.published - span,
    article.published + span,
    article.sourceId,
  );
  const left = headline(article.title);
  let group = digest("story:" + article.id),
    best = 0;
  for (const peer of peers) {
    if (article.url && peer.url === article.url) {
      group = peer.story;
      break;
    }
    if (left.size < 7) continue;
    const right = headline(peer.title);
    const score =
      (2 * left.intersection(right).size) / (left.size + right.size);
    if (score >= 0.8 && score > best) {
      group = peer.story;
      best = score;
    }
  }
  db.run(
    "REPLACE INTO headlines VALUES(?,?,?,?,?,?)",
    article.id,
    article.sourceId,
    article.published,
    article.title,
    article.url,
    group,
  );
  return group;
}
