import type {
  Article,
  Settings,
  Source,
} from "../../packages/contracts/api.ts";
import { candidateLimit } from "../ai/decision.ts";
import { profile } from "../ai/profiles.ts";
import { need, type Store } from "./store.ts";

type Candidate = {
  id: string;
  version: number;
  revision: number;
  expanding: boolean;
  score: number;
};
export type Selection = {
  source: string;
  model: string;
  minimum: number;
  revision: number;
  items: Candidate[];
};

export function allowedSource(s?: Source) {
  return (
    !!s &&
    !s.single &&
    !s.muted &&
    !s.blocked &&
    !s.url.includes("…") &&
    s.status === "正常"
  );
}
// Full text expansion keeps the feed fingerprint and advances the version
// once. A feed edit or an intervening user action invalidates this candidate.
function sameEntry(a: Article, c: Candidate) {
  if (a.version === c.version) return a.revision === c.revision;
  if (!c.expanding || a.version !== c.version + 1) return false;
  return (
    (a.content === "full" && a.revision === c.revision + 1) ||
    (a.content === "excerpt" && a.revision === c.revision)
  );
}
function candidate(a: Article | undefined, source: string, c: Candidate) {
  return (
    a &&
    a.sourceId === source &&
    sameEntry(a, c) &&
    !a.duplicateOf &&
    !a.saved &&
    !a.reading &&
    !a.muted &&
    !a.read &&
    a.manual === "inherit" &&
    a.feedback !== "less"
  );
}
export function scheduleSelection(
  db: Store,
  source: Source,
  ranked: { article: Article; score: number }[],
) {
  if (!allowedSource(source) || !ranked.length) return;
  const candidates = ranked
    .slice(0, candidateLimit)
    .map(({ article, score }) => ({
      id: article.id,
      version: article.version,
      revision: article.revision,
      expanding: article.content === "queued",
      score,
    }));
  // One batch per poll. Bound backlog while offline and never retry a claimed request.
  db.run(
    "DELETE FROM article_selections WHERE seq IN (SELECT seq FROM article_selections ORDER BY seq DESC LIMIT -1 OFFSET 127)",
  );
  db.run(
    "INSERT INTO article_selections(source,candidates,expires) VALUES(?,?,?)",
    source.id,
    JSON.stringify(candidates),
    db.now() + 15 * 60000,
  );
}
export function selectionChanged(before: Settings, after: Settings) {
  const a = profile(before, "selection"),
    b = profile(after, "selection");
  return (
    before.enabled !== after.enabled ||
    before.later?.minimum !== after.later?.minimum ||
    a?.id !== b?.id ||
    a?.model !== b?.model
  );
}

export function claimSelection(db: Store) {
  const row = db.one(
    "DELETE FROM article_selections WHERE seq=(SELECT min(seq) FROM article_selections) RETURNING source,candidates,expires",
  );
  if (!row || row.expires <= db.now()) return;
  const settings = db.settings;
  const p = profile(settings, "selection");
  const minimum = settings.later?.minimum;
  if (
    !settings.enabled ||
    !p ||
    !minimum ||
    !allowedSource(db.get("sources", row.source))
  )
    return;
  const candidates: Candidate[] = JSON.parse(row.candidates);
  const articles = db.many(
    "articles",
    candidates.map((c) => c.id),
  );
  const items = candidates.filter((c) =>
    candidate(articles.get(c.id), row.source, c),
  );
  if (!items.length) return;
  const selection: Selection = {
    source: row.source,
    model: p.model,
    minimum,
    revision: settings.ai!.revision,
    items,
  };
  const stories = items.map((c) => articles.get(c.id)!.storyId).filter(Boolean);
  const read = new Set(
    db
      .rows(
        `SELECT DISTINCT h.story FROM headlines h INDEXED BY headlines_story
   JOIN library l ON l.id=h.id AND l.kind='articles'
   WHERE h.story IN (SELECT value FROM json_each(?)) AND json_extract(l.body,'$.read')=1`,
        JSON.stringify(stories),
      )
      .map((r) => r.story),
  );
  const input = items.map((c) => {
    const a = articles.get(c.id)!;
    return {
      title: a.title.slice(0, 180),
      excerpt: a.paragraphs
        .slice(0, 2)
        .map((t) => t.slice(0, 480))
        .join(" ")
        .slice(0, 480),
      interest: c.score,
      readSimilar: read.has(a.storyId),
    };
  });
  return { selection, input };
}

// Recheck the whole payload on handoff. On return, discard individual articles
// the reader touched while the request was in flight.
export function currentSelection(
  db: Store,
  job: Selection,
  model: string | undefined,
  beforeSend: boolean,
) {
  const settings = db.settings;
  const p = profile(settings, "selection");
  need(
    settings.enabled &&
      settings.later?.minimum === job.minimum &&
      settings.ai?.revision === job.revision &&
      p?.provider === "ollama-cloud" &&
      model === job.model &&
      p.model === model &&
      allowedSource(db.get("sources", job.source)),
    "選別が取り消されました",
    403,
  );
  const articles = db.many(
    "articles",
    job.items.map((c) => c.id),
  );
  for (const c of job.items) {
    const a = articles.get(c.id);
    if (!candidate(a, job.source, c)) {
      need(!beforeSend, "記事が更新されました", 403);
      articles.delete(c.id);
    }
  }
  return { articles, settings };
}
