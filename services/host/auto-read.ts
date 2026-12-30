import { route } from "../ai/profiles.ts";
import type {
  Article,
  Settings,
  Source,
} from "../../packages/contracts/api.ts";
import { need, type Store } from "./store.ts";

export function manualSummary(
  settings: Settings,
  use: "laterSummary" | "rssSummary",
) {
  const fallback =
    use === "laterSummary" ? settings.later?.provider : settings.rss?.provider;
  return route(settings, use, fallback || "");
}

export function rssProvider(settings: Settings, source?: Source) {
  const rule = settings.rss;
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
  ) {
    const summary = route(settings, "rssSummary", rule.provider);
    const translation = route(settings, "rssTranslation", rule.provider);
    return {
      ...translation,
      model: translation.model,
      summaryProvider: summary.provider,
      summaryModel: summary.model,
    };
  }
}

type RssRoute = NonNullable<ReturnType<typeof rssProvider>>;
export function matchesRss(a: Article, target: RssRoute | undefined) {
  const rss = a.rss;
  return (
    !!rss &&
    !!target &&
    rss.provider === target.provider &&
    rss.model === target.model &&
    rss.reasoning === target.reasoning &&
    (rss.summaryProvider ?? rss.provider) === target.summaryProvider &&
    rss.summaryModel === target.summaryModel
  );
}
export function queueRss(a: Article, target: RssRoute) {
  if (!a.paragraphs.length && (!a.content || a.content === "full")) return;
  if (a.content === "partial" || a.content === "excerpt") a.content = "queued";
  const saved = a.reading?.brief;
  const reusable =
    saved?.status === "ready" &&
    saved.provider === target.summaryProvider &&
    saved.model === target.summaryModel &&
    (a.saved || a.reading?.revision === a.revision);
  a.rss = { ...(reusable ? saved : {}), ...target, status: "queued" };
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
    (changed ?? db.all("sources")).map((s) => [s.id, rssProvider(settings, s)]),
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
        if (a.rss?.summaryOnly) continue;
        if (matchesRss(a, provider)) continue;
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
  const rss = a.rss;
  const manual =
    rss?.summaryOnly && manualSummary(db.settings, rss.summaryOnly);
  need(
    a.revision === revision &&
      a.rss?.status === "running" &&
      a.rss.job === job &&
      (manual
        ? manual.provider === provider &&
          provider === rss?.summaryProvider &&
          manual.model === rss?.summaryModel
        : (a.rss.provider === provider || a.rss.summaryProvider === provider) &&
          matchesRss(
            a,
            rssProvider(db.settings, db.get("sources", a.sourceId)),
          )),
    "RSS の自動生成が取り消されました",
    403,
  );
  return a;
}
