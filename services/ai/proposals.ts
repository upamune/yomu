import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Citation, Proposal } from "../../packages/contracts/api.ts";
import { need, Store } from "../host/store.ts";
import { apply, schedulePatch, configure } from "../host/library.ts";
export const citation = z.strictObject({
  articleId: z.string(),
  revision: z.int().positive(),
  paragraph: z.int().nonnegative(),
  quote: z.string().trim().min(1).max(8000),
});
export function verify(read: ReturnType<Store["articles"]>, c: Citation) {
  const a = read(c.articleId, c.revision);
  need(
    a.paragraphs[c.paragraph]?.includes(c.quote),
    "引用が本文と一致しません",
    409,
  );
  return a;
}
type Action =
  | { kind: "schedule"; settings: z.infer<typeof schedulePatch>; base: string }
  | { kind: "feedback"; target: string; value: "more" | "less"; base: number };
function record(
  db: Store,
  action: Action,
  proposal: Omit<Proposal, "id" | "kind">,
) {
  const result = { ...proposal, id: randomUUID(), kind: action.kind };
  db.run(
    "INSERT INTO pending VALUES(?,?,?)",
    result.id,
    JSON.stringify(action),
    db.now() + 86400000,
  );
  db.put("proposals", result);
  return result;
}
function schedule(db: Store) {
  const { times, weekdays, zone } = db.settings;
  return JSON.stringify({ times, weekdays, zone });
}
export function proposeSchedule(db: Store, body: unknown) {
  const base = schedule(db),
    settings = schedulePatch.parse(body);
  return record(
    db,
    { kind: "schedule", settings, base },
    {
      title: "定時便の変更",
      before: base,
      after: JSON.stringify({ ...JSON.parse(base), ...settings }),
      warnings: [],
      citations: [],
    },
  );
}
export function proposeFeedback(
  db: Store,
  target: string,
  value: "more" | "less",
) {
  const a = db.article(target);
  return record(
    db,
    { kind: "feedback", target, value, base: a.version },
    {
      title: a.title,
      before: a.reason,
      after: value === "more" ? "読みたい" : "今は違う",
      warnings: [],
      citations: [],
    },
  );
}
export function approve(db: Store, id: string, accept: boolean) {
  return db.atomic(() => {
    need(!id.startsWith("agent:"), "提案がありません", 404);
    const pending = need(
      db.one("SELECT * FROM pending WHERE id=?", id),
      "提案がありません",
      404,
    );
    if (accept) {
      need(pending.expires > db.now(), "提案が失効しています", 409);
      const action = JSON.parse(pending.action) as Action;
      switch (action.kind) {
        case "schedule":
          need(action.base === schedule(db), "設定が更新されています", 409);
          configure(db, action.settings);
          break;
        case "feedback":
          need(
            action.base === db.article(action.target).version,
            "記事が更新されています",
            409,
          );
          apply(db, "owner", [
            {
              id,
              field: "feedback",
              target: action.target,
              value: action.value,
              base: action.base,
            },
          ]);
          break;
      }
    }
    db.run("DELETE FROM pending WHERE id=?", id);
    db.remove("proposals", id);
    return {};
  });
}
