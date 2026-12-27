import type { Article } from "../../packages/contracts/api.ts";
import { normalize, digest, Store } from "./store.ts";

type Identity = Pick<Article, "title" | "url">;
const week = 7 * 86400000;
function keys(a: Identity) {
  const title = normalize(a.title).replace(/\s+/gu, " ").trim();
  const keys: string[] = [];
  if (Array.from(title).length >= 14) keys.push("title:" + title);
  if (a.url) keys.push("url:" + a.url.split("#")[0]);
  return keys;
}

// Existing subscriptions keep their articles, positions and actions. Only set
// visibility metadata, choosing the first imported copy as the primary one.
export function indexCopies(db: Store) {
  if (db.one("SELECT 1 FROM config WHERE key='copies'")) return;
  db.atomic(() => {
    const seen = new Map<
      string,
      Pick<Article, "id" | "published" | "sourceId">
    >();
    const feeds = new Set(
      db
        .all("sources")
        .filter((s) => !s.single)
        .map((s) => s.id),
    );
    const changed: Article[] = [];
    for (const { body } of db.rows(
      "SELECT l.body FROM headlines h JOIN library l ON l.id=h.id AND l.kind='articles' WHERE l.body IS NOT NULL ORDER BY h.published,h.rowid",
    )) {
      const a: Article = JSON.parse(body);
      if (a.duplicateOf) continue;
      const identity = keys(a);
      const primary = identity
        .map((k) => seen.get(k))
        .find(
          (p) =>
            p && p.sourceId !== a.sourceId && a.published - p.published <= week,
        );
      if (primary) a.duplicateOf = primary.id;
      else
        for (const k of identity)
          seen.set(k, {
            id: a.id,
            sourceId: a.sourceId,
            published: a.published,
          });
      // Existing excerpts participate only on the next explicit save.
      const partial =
        !a.saved &&
        !a.reading &&
        !a.content &&
        feeds.has(a.sourceId) &&
        a.url &&
        a.paragraphs.length <= 2 &&
        a.paragraphs.join("").length < 480;
      if (partial) a.content = "partial";
      if (primary || partial) changed.push(a);
    }
    for (const a of changed) db.put("articles", a);
    db.run("INSERT INTO config VALUES('copies','1')");
  });
}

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
  const span = week;
  const dates = articles.map((a) => a.published);
  const peers = db.rows<{
    id: string;
    duplicateOf?: string;
    title: string;
    url: string;
    story: string;
    published: number;
    grams?: Set<string>;
  }>(
    "SELECT h.id,h.title,h.url,h.story,h.published,json_extract(l.body,'$.duplicateOf') duplicateOf FROM headlines h JOIN library l ON l.id=h.id AND l.kind='articles' WHERE h.published BETWEEN ? AND ? AND h.source<>? ORDER BY h.published DESC,h.id",
    Math.min(...dates) - span,
    Math.max(...dates) + span,
    articles[0].sourceId,
  );
  const byIdentity = new Map<string, typeof peers>();
  for (const p of peers) {
    if (p.duplicateOf) continue;
    for (const key of keys(p)) {
      const group = byIdentity.get(key) ?? [];
      group.push(p);
      byIdentity.set(key, group);
    }
  }
  let start = 0;
  for (const article of articles.toSorted(
    (a, b) => b.published - a.published,
  )) {
    while (
      start < peers.length &&
      peers[start].published > article.published + span
    )
      start++;
    article.duplicateOf = keys(article)
      .flatMap((k) => byIdentity.get(k) ?? [])
      .find((p) => Math.abs(p.published - article.published) <= span)?.id;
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
