import { scheduleSelection } from "./selection.ts";
import { profile, savedRoute } from "../ai/profiles.ts";
import type {
  Article,
  Settings,
  Source,
} from "../../packages/contracts/api.ts";
import { normalize, type Store } from "./store.ts";

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
function words(title: string) {
  const tokens = new Set<string>();
  for (const part of segmenter.segment(normalize(title).slice(0, 180))) {
    if (part.isWordLike && part.segment.length >= 2) tokens.add(part.segment);
  }
  return tokens;
}

// Learn title-word likelihoods from explicit choices. Blood already accounts
// for source, topics, and time decay. Never train on automatic saves.
export function rankLater(db: Store, articles: Article[]) {
  const samples = db.rows<{ title: string; positive: number }>(`
    WITH labels AS (
      SELECT id,kind IN ('saved','star','more') AS positive,at
      FROM signals WHERE kind IN ('saved','star','more','less','off')
      UNION ALL SELECT id,wanted,at FROM evaluations WHERE wanted IS NOT NULL
    ), recent AS (
      SELECT id,positive,max(at) FROM labels GROUP BY id ORDER BY max(at) DESC,id LIMIT 256
    ) SELECT h.title,r.positive FROM recent r JOIN headlines h ON h.id=r.id
  `);
  const counts = new Map<string, number[]>();
  const totals = [0, 0];
  for (const { title, positive } of samples) {
    totals[positive]++;
    for (const word of words(title)) {
      const pair = counts.get(word) ?? [0, 0];
      pair[positive]++;
      counts.set(word, pair);
    }
  }
  // A bounded log-odds update keeps rare words from dominating. Scores
  // are ranking signals, not calibrated probabilities.
  return articles
    .map((article) => {
      const prior = Math.max(1, Math.min(99, article.score));
      let evidence = 0;
      for (const word of words(article.title)) {
        const pair = counts.get(word);
        if (!pair || Math.max(...pair) < 2) continue;
        evidence +=
          Math.log((pair[1] + 1) / (totals[1] + 2)) -
          Math.log((pair[0] + 1) / (totals[0] + 2));
      }
      const odds =
        (prior / (100 - prior)) * Math.exp(Math.max(-3, Math.min(3, evidence)));
      return { article, score: Math.round((100 * odds) / (1 + odds)) };
    })
    .sort(
      (a, b) => b.score - a.score || b.article.published - a.article.published,
    );
}

export function saveLater(
  db: Store,
  a: Article,
  settings: Settings,
  score?: number,
) {
  if (a.saved) return;
  const at = db.now();
  const targetProfile = profile(settings, "translation");
  const awaitingText = a.content && a.content !== "full";
  if (targetProfile && (a.paragraphs.length || awaitingText)) {
    db.run(
      "INSERT OR REPLACE INTO saved_translations(article,provider,model,reasoning) VALUES(?,?,?,?)",
      a.id,
      targetProfile.provider,
      targetProfile.model,
      targetProfile.reasoning ?? "",
    );
  }
  if (
    a.reading?.archivedAt !== undefined &&
    a.reading.revision === a.revision
  ) {
    a.saved = true;
    a.reading = {
      ...a.reading,
      archivedAt: undefined,
      revision: undefined,
      at,
    };
    return;
  }
  if (a.content === "partial" || a.content === "excerpt") a.content = "queued";
  const target =
    a.rss && a.rss.status !== "failed" ? undefined : savedRoute(settings);
  a.saved = true;
  a.reading = {
    at,
    score,
    brief:
      target && (a.paragraphs.length || a.content === "queued")
        ? { ...target, status: "queued" }
        : undefined,
  };
  db.run("INSERT INTO events(id,kind,at) VALUES(?,'saved',?)", a.id, at);
}

// Do not cancel a job a reader has opened, or discard a finished translation.
export function cancelSavedTranslations(db: Store, ids: string[]) {
  if (!ids.length) return;
  const jobs = db
    .rows(
      "DELETE FROM saved_translations WHERE article IN (SELECT value FROM json_each(?)) RETURNING job",
      JSON.stringify(ids),
    )
    .flatMap(({ job }) => (job ? [job] : []));
  if (jobs.length)
    db.run(
      "DELETE FROM translation_jobs WHERE id IN (SELECT value FROM json_each(?)) AND state IN ('queued','running')",
      JSON.stringify(jobs),
    );
}

export function selectLater(
  db: Store,
  source: Source,
  fresh: Article[],
  settings: Settings,
) {
  const minimum = settings.later?.minimum;
  if (
    !minimum ||
    !settings.enabled ||
    source.muted ||
    source.blocked ||
    source.status !== "正常"
  )
    return;
  const ranked = rankLater(
    db,
    fresh.filter((a) => !a.duplicateOf && !a.saved && !a.muted && !a.read),
  );
  if (profile(settings, "selection")) {
    scheduleSelection(db, source, ranked);
    return;
  }
  // Bound the queue impact of a new subscription or a large backfill.
  for (const { article, score } of ranked.slice(0, 3)) {
    if (score < minimum) break;
    saveLater(db, article, settings, score);
    db.put("articles", article);
  }
}
