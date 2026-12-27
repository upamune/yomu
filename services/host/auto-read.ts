import type {
  Article,
  Settings,
  Source,
} from "../../packages/contracts/api.ts";
import { need, type Store } from "./store.ts";

export function rssProvider(rule: Settings["rss"], source?: Source) {
  if (
    !rule?.provider ||
    !source ||
    source.single ||
    source.blocked ||
    source.status === "停止" ||
    source.url.includes("…")
  )
    return;
  if (
    rule.feeds.includes(source.id) ||
    [source.folder, ...(source.extraFolders ?? [])].some(
      (folder) => folder && rule.folders.includes(folder),
    )
  )
    return rule.provider;
}

export function queueRss(a: Article, provider: string) {
  if (!a.paragraphs.length && (!a.content || a.content === "full")) return;
  if (a.content === "partial" || a.content === "excerpt") a.content = "queued";
  const saved = a.reading?.brief;
  const reusable =
    saved?.status === "ready" &&
    saved.provider === provider &&
    (a.saved || a.reading?.revision === a.revision);
  a.rss = { ...(reusable ? saved : {}), provider, status: "queued" };
  if (saved?.status === "queued") delete a.reading!.brief;
}

export function pendingRss(a: Article) {
  return a.rss?.status === "queued" || a.rss?.status === "running";
}

// Read only matching IDs first, never the whole library of article bodies.
// Cancellation removes pending work, not completed translations or reading state.
export function reconcileRss(
  db: Store,
  settings: Settings,
  unread = false,
  changed?: Source[],
) {
  const bySource = new Map(
    (changed ?? db.all("sources")).map((s) => [
      s.id,
      rssProvider(settings.rss, s),
    ]),
  );
  const active = [...bySource].filter(([, p]) => p).map(([id]) => id);
  const ids = db.rows<{ id: string }>(
    `
    SELECT id FROM library INDEXED BY queued_rss
    WHERE kind='articles' AND json_extract(body,'$.rss.status') IN ('queued','running')
    AND json_extract(body,'$.sourceId') IN (SELECT value FROM json_each(?))
    UNION
    SELECT l.id FROM headlines h CROSS JOIN library l ON h.id=l.id
    WHERE h.source IN (SELECT value FROM json_each(?)) AND l.kind='articles'
      AND json_extract(l.body,'$.read')=0 AND json_extract(l.body,'$.rss.status') IS NOT 'ready'
  `,
    JSON.stringify([...bySource.keys()]),
    JSON.stringify(unread ? active : []),
  );
  for (let i = 0; i < ids.length; i += 32) {
    const articles = db.many(
      "articles",
      ids.slice(i, i + 32).map((hit) => hit.id),
    );
    for (const a of articles.values()) {
      const provider = bySource.get(a.sourceId);
      if (pendingRss(a)) {
        if (a.rss?.provider === provider) continue;
        delete a.rss;
        if (!a.saved && (a.content === "queued" || a.content === "fetching"))
          a.content = "partial";
      }
      if (unread && provider && !a.read) queueRss(a, provider);
      db.put("articles", a);
    }
  }
}

export function checkRss(
  db: Store,
  id: string,
  revision: number,
  provider: string,
  job: string,
) {
  const a = need(db.get("articles", id));
  need(
    a.revision === revision &&
      a.rss?.status === "running" &&
      a.rss.job === job &&
      a.rss.provider === provider &&
      rssProvider(db.settings.rss, db.get("sources", a.sourceId)) === provider,
    "RSS の自動生成が取り消されました",
    403,
  );
  return a;
}
