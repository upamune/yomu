import { randomUUID } from "node:crypto";
import {
  Client,
  defineWorkflow,
  RunCancelledError,
  RunFailedError,
  silentLogger,
  Worker,
  type WorkflowContext,
} from "chibitempo";
import { type Store, need } from "../host/store.ts";
import { claimSelection } from "../host/selection.ts";
import {
  claimBrief,
  finishBrief,
  recoverBriefs,
  nextBriefSQL,
} from "./brief.ts";
import { finishSelection } from "./select.ts";
import { Interrupted, TranslationPaused, Unclaimed } from "./attempt.ts";
import {
  scheduleSavedTranslation,
  claimTranslation,
  finishTranslation,
  failTranslation,
  nextTranslationSQL,
} from "./translation-jobs.ts";
import { PlamoRateLimit } from "./plamo.ts";
import { invoke } from "./chat.ts";

const ttl = {
  translation: 15 * 60_000,
  prepare: 60 * 60_000,
  selection: 15 * 60_000,
};
type Lane = keyof typeof ttl;
const attempts = 3;

// Claim and record the intent together. Even when the HTTP start response is
// lost, the next dispatch uses the same opaque ID, not a fresh invocation.
export function reserveRun(db: Store, lane: Lane): string | undefined {
  const active = db.one("SELECT id,expires FROM ai_runs WHERE lane=?", lane);
  if (active) {
    if (active.expires > db.now()) return active.id;
    retire(db, active.id, lane);
    return;
  }
  if (lane === "translation") scheduleSavedTranslation(db);
  const ready =
    lane === "translation"
      ? nextTranslationSQL
      : lane === "prepare"
        ? nextBriefSQL
        : "SELECT 1 FROM article_selections LIMIT 1";
  if (!db.one(ready)) return;
  return db.atomic(() => {
    const id = randomUUID();
    const job =
      lane === "translation"
        ? claimTranslation(db, id)
        : lane === "prepare"
          ? claimBrief(db)
          : claimSelection(db);
    if (!job) return;
    db.run(
      "INSERT INTO ai_runs(id,lane,payload,expires) VALUES(?,?,?,?)",
      id,
      lane,
      db.seal(JSON.stringify(job)),
      db.now() + ttl[lane],
    );
    return id;
  });
}

function retire(db: Store, id: string, lane: Lane) {
  db.atomic(() => {
    const row = db.one(
      "DELETE FROM ai_runs WHERE id=? AND lane=? RETURNING payload",
      id,
      lane,
    );
    if (row && lane === "translation") failTranslation(db, id);
    if (row && lane === "prepare")
      recoverBriefs(db, JSON.parse(db.open(row.payload)).id);
  });
}

// Persist a fence BEFORE the provider call. A new lease cannot distinguish a
// crash during billing from a lost response. Only a proven non-dispatch or explicit rejection may
// remove the fence. Checkpoint bodies stay encrypted in yomu, never in logs
// or in chibitempo's run history.
function durableCall(
  ctx: WorkflowContext,
  id: string,
  call: typeof invoke,
): typeof invoke {
  return async (db, provider, prompt, refs, purpose, work, model) => {
    const step =
      purpose === "TRANSLATE"
        ? "translation-" + refs[0].paragraph + "-" + (work?.offset ?? 0)
        : purpose.toLowerCase();
    const response = () =>
      db.one("SELECT response FROM ai_steps WHERE run=? AND step=?", id, step)
        ?.response;
    const request = (retrying: boolean) =>
      ctx.step(step, async ({ signal, attempt }) => {
        signal.throwIfAborted();
        const inserted = db.run(
          "INSERT OR IGNORE INTO ai_steps(run,step) SELECT id,? FROM ai_runs WHERE id=? AND expires>?",
          step,
          id,
          db.now(),
        );
        if (!inserted.changes) return !!response();
        if (
          retrying &&
          work &&
          "translationJob" in work &&
          db.one(
            "SELECT 1 FROM translation_jobs WHERE run=? AND state='paused'",
            id,
          )
        )
          return "paused" as const;
        let raw: string;
        try {
          raw = await call(
            db,
            provider,
            prompt,
            refs,
            purpose,
            { ...need(work), run: id },
            model,
          );
        } catch (e) {
          if (
            !(e instanceof PlamoRateLimit) &&
            !(e instanceof Unclaimed && attempt < attempts)
          )
            return false;
          db.run(
            "DELETE FROM ai_steps WHERE run=? AND step=? AND response IS NULL",
            id,
            step,
          );
          if (e instanceof PlamoRateLimit) {
            // Never occupy a lane beyond the run deadline for a daily quota.
            const live = db.one(
              "SELECT 1 FROM ai_runs WHERE id=? AND expires>?",
              id,
              db.now() + e.delayMs,
            );
            return live ? e.delayMs : false;
          }
          throw new Error("bridge unavailable before dispatch");
        }
        if (Buffer.byteLength(raw) > 2 * 1024 * 1024) return false;
        return (
          db.run(
            "UPDATE ai_steps SET response=? WHERE run=? AND step=?",
            db.seal(raw),
            id,
            step,
          ).changes === 1
        );
      });
    let ok = false;
    try {
      // chibitempo journals each occurrence of the step and timer. The
      // provider call rechecks the profile, article and trial on every retry.
      for (let n = 1; n <= attempts; n++) {
        const result = await request(n > 1);
        ctx.signal.throwIfAborted();
        if (result === "paused") throw new TranslationPaused();
        if (typeof result === "boolean") {
          ok = result;
          break;
        }
        if (n < attempts) await ctx.sleep(step + "-retry-after", result);
      }
    } catch (cause) {
      if (cause instanceof TranslationPaused) throw cause;
      throw new Interrupted("workflow interrupted", { cause });
    }
    need(
      ok &&
        db.one("SELECT 1 FROM ai_runs WHERE id=? AND expires>?", id, db.now()),
    );
    return db.open(need(response()));
  };
}

export function aiWorkflows(
  db: Store,
  client: Client,
  call = invoke,
  leaseMs = 30000,
) {
  const workflow = defineWorkflow({
    name: "yomu-automatic-v1",
    queue: "yomu",
    retry: { maxAttempts: attempts, initialInterval: "2s" },
    async run(ctx, { id }: { id: string }) {
      const record = db.one(
        "SELECT payload,lane FROM ai_runs WHERE id=? AND expires>?",
        id,
        db.now(),
      );
      if (!record) return;
      const job = JSON.parse(db.open(record.payload));
      const checkpoint = durableCall(ctx, id, call);
      try {
        if (record.lane === "translation")
          await finishTranslation(db, job.id, id, checkpoint, job.start);
        else if (record.lane === "prepare")
          await finishBrief(db, job, checkpoint);
        else await finishSelection(db, job, checkpoint);
      } catch (error) {
        if (error instanceof Interrupted) throw error.cause;
        throw new Error("automatic task failed");
      }
    },
  });
  const worker = new Worker({
    client,
    workflows: [workflow],
    concurrency: 3,
    leaseMs,
    handleSignals: false,
    logger: silentLogger,
    pollWaitMs: 5000,
  });
  async function dispatch(lane: Lane) {
    const id = reserveRun(db, lane);
    if (!id) return false;
    const handle = await client.start(
      workflow,
      { id },
      { idempotencyKey: id, timeout: ttl[lane] },
    );
    try {
      await handle.result({ timeout: ttl[lane] });
    } catch (e) {
      if (!(e instanceof RunFailedError || e instanceof RunCancelledError))
        throw e;
    }
    retire(db, id, lane);
    return true;
  }
  return { worker, dispatch };
}
