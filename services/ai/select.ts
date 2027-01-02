import { Interrupted } from "./attempt.ts";
import { claimSelection, currentSelection } from "../host/selection.ts";
import { saveLater } from "../host/later.ts";
import { need, type Store } from "../host/store.ts";
import { invoke, enabled } from "./chat.ts";
import { probabilities } from "./decision.ts";

export async function selectNext(db: Store, call: typeof invoke = invoke) {
  if (!db.one("SELECT 1 FROM article_selections LIMIT 1")) return false;
  const job = db.atomic(() => claimSelection(db));
  if (!job) return false;
  return finishSelection(db, job, call);
}

export async function finishSelection(
  db: Store,
  job: NonNullable<ReturnType<typeof claimSelection>>,
  call: typeof invoke,
) {
  const { selection, input } = job;
  try {
    need(enabled(db).includes("ollama-cloud"));
    const raw = await call(
      db,
      "ollama-cloud",
      { system: "", user: JSON.stringify(input) },
      [],
      "DECISION",
      { selection },
      selection.model,
    );
    const scores = probabilities(raw, input.length);
    const ranked = selection.items
      .map((c, i) => ({
        id: c.id,
        score: Math.round(scores[i].save * 100),
        ...scores[i],
        readSimilar: input[i].readSimilar,
      }))
      .filter(
        (x) =>
          x.save * 100 >= selection.minimum &&
          x.ad < 0.5 &&
          (!x.readSimilar || x.repeat < 0.5),
      )
      .sort(
        (a, b) =>
          b.save - a.save || b.relevant - a.relevant || b.depth - a.depth,
      );
    db.atomic(() => {
      const { articles, settings } = currentSelection(
        db,
        selection,
        selection.model,
        false,
      );
      let saved = 0;
      const stories = new Set<string>();
      for (const r of ranked) {
        const a = articles.get(r.id);
        if (!a || (a.storyId && stories.has(a.storyId))) continue;
        saveLater(db, a, settings, r.score);
        db.put("articles", a);
        if (a.storyId) stories.add(a.storyId);
        if (++saved === 3) break;
      }
    });
  } catch (error) {
    if (error instanceof Interrupted) throw error;
    // Never retry an ambiguous cloud charge or switch providers.
    console.warn("記事の選別を見送りました");
  }
  return true;
}
