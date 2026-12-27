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
// Page the date index across the batch. Exact copies can be older than
// the first 500 fuzzy candidates, so retain their IDs, not earlier pages.
type Peer = {
  id: string;
  duplicateOf?: string;
  title: string;
  url: string;
  story: string;
  published: number;
  grams?: Set<string>;
};
const pageSize = 500;
export function assignStories(db: Store, articles: Article[]) {
  if (!articles.length) return;
  const work = articles.map((a) => ({
    a,
    identity: keys(a),
    copies: new Map<string, string>(),
    left: headline(a.title),
    remaining: 500,
    best: 0,
    group: digest("story:" + a.id),
  }));
  const dates = articles.map((a) => a.published);
  const low = Math.min(...dates) - week;
  let high = Math.max(...dates) + week;
  let after = "";
  for (;;) {
    const peers = db.rows<Peer>(
      `SELECT h.id,h.title,h.url,h.story,h.published,json_extract(l.body,'$.duplicateOf') duplicateOf
       FROM headlines h JOIN library l ON l.id=h.id AND l.kind='articles'
       WHERE h.published BETWEEN ? AND ? AND h.source<>? AND (h.published<? OR h.id>?)
       ORDER BY h.published DESC,h.id LIMIT ?`,
      low,
      high,
      articles[0].sourceId,
      high,
      after,
      pageSize,
    );
    if (!peers.length) break;
    const byIdentity = new Map<string, Peer[]>();
    for (const p of peers) {
      if (p.duplicateOf) continue;
      for (const key of keys(p)) {
        const group = byIdentity.get(key) ?? [];
        group.push(p);
        byIdentity.set(key, group);
      }
    }
    const last = peers.at(-1)!;
    for (const item of work) {
      const { a, identity, copies, left } = item;
      if (
        a.published + week < last.published ||
        a.published - week > peers[0].published
      )
        continue;
      for (const key of identity) {
        if (copies.has(key)) continue;
        const match = byIdentity
          .get(key)
          ?.find((p) => Math.abs(p.published - a.published) <= week);
        if (match) copies.set(key, match.id);
      }
      if (!item.remaining) continue;
      for (const peer of peers) {
        if (peer.published > a.published + week) continue;
        if (peer.published < a.published - week || !item.remaining) break;
        item.remaining--;
        if (a.url && peer.url === a.url) {
          item.group = peer.story;
          item.remaining = 0;
          break;
        }
        if (left.size < 7) continue;
        const right = (peer.grams ??= headline(peer.title));
        if (
          2 * Math.min(left.size, right.size) <
          0.8 * (left.size + right.size)
        )
          continue;
        let matches = 0;
        for (const gram of left) if (right.has(gram)) matches++;
        const score = (2 * matches) / (left.size + right.size);
        if (score >= 0.8 && score > item.best) {
          item.group = peer.story;
          item.best = score;
        }
      }
    }
    if (peers.length < pageSize) break;
    high = last.published;
    after = last.id;
  }
  for (const { a, identity, copies, group } of work) {
    a.duplicateOf = identity.map((key) => copies.get(key)).find(Boolean);
    a.storyId = group;
    db.run(
      "REPLACE INTO headlines VALUES(?,?,?,?,?,?)",
      a.id,
      a.sourceId,
      a.published,
      a.title,
      a.url,
      group,
    );
  }
}
