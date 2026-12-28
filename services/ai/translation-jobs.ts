import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { TranslationProgress } from "../../packages/contracts/api.ts";
import { need, type Store } from "../host/store.ts";
import { chatInput, checkSources, enabled, type invoke } from "./chat.ts";
import { matchingTranslation } from "./profiles.ts";
import { translatePart } from "./translate.ts";
import { Interrupted } from "./attempt.ts";

const startInput = z.strictObject({
  action: z.literal("start"),
  articleId: z.string().min(1),
  revision: z.int().positive(),
  provider: chatInput.shape.provider,
  model: z.string().min(1).max(160).optional(),
  paragraph: z.int().nonnegative().optional(),
});
export const translationJobInput = z.union([
  startInput,
  z.strictObject({
    action: z.enum(["poll", "pause", "resume", "retry"]),
    id: z.uuid(),
    after: z.int().nonnegative().default(0),
  }),
]);

// The same article revision, provider, model and range share one request.
// Do not submit a new request when merely reconnecting to an expired job.
const retention = 7 * 24 * 60 * 60 * 1000;
export function pruneTranslations(db: Store) {
  db.run(
    "DELETE FROM translation_jobs WHERE run IS NULL AND updated<?",
    db.now() - retention,
  );
}

function source(
  db: Store,
  articleId: string,
  revision: number,
  target: number,
  provider: string,
  model: string,
) {
  need(
    enabled().some((id) => id === provider),
    "プロバイダーを利用できません",
    403,
  );
  need(
    matchingTranslation(db.settings, provider, model || undefined),
    "翻訳設定が変更されました",
    409,
  );
  const article = db.article(articleId, revision);
  const paragraph = Math.max(0, target);
  need(
    article.paragraphs[paragraph],
    "翻訳する段落がありません",
    422,
  );
  checkSources(db, [article.sourceId]);
  return article;
}

function start(db: Store, input: z.infer<typeof startInput>) {
  const {
    articleId,
    revision,
    provider,
    model = "",
    paragraph: target = -1,
  } = input;
  const article = source(db, articleId, revision, target, provider, model);
  pruneTranslations(db);
  const current = db.one(
    "SELECT id FROM translation_jobs WHERE article=? AND revision=? AND provider=? AND model=? AND target=?",
    articleId,
    revision,
    provider,
    model,
    target,
  );
  if (current) return current.id;
  // Limit both outstanding requests and storage for encrypted results.
  need(
    db.one(
      "SELECT count(*) n FROM translation_jobs WHERE state IN ('queued','running')",
    )!.n < 8,
    "翻訳が混み合っています",
    429,
  );
  db.run(
    "DELETE FROM translation_jobs WHERE id IN (SELECT id FROM translation_jobs WHERE run IS NULL AND state IN ('ready','failed') ORDER BY updated DESC LIMIT -1 OFFSET 55)",
  );
  need(
    db.one("SELECT count(*) n FROM translation_jobs")!.n < 64,
    "一時停止中の翻訳を再開してください",
    409,
  );
  const id = randomUUID();
  db.run(
    "INSERT INTO translation_jobs(id,article,revision,provider,model,target,state,total,updated) VALUES(?,?,?,?,?,?,'queued',?,?)",
    id,
    articleId,
    revision,
    provider,
    model,
    target,
    target < 0 ? article.paragraphs.length : 1,
    db.now(),
  );
  return id;
}

export function translationJob(db: Store, body: unknown): TranslationProgress {
  const req = translationJobInput.parse(body);
  return db.atomic(() => {
    const id = req.action === "start" ? start(db, req) : req.id;
    const job = need(
      db.one("SELECT * FROM translation_jobs WHERE id=?", id),
      "翻訳の保存期限が切れました",
      404,
    );
    const after = req.action === "start" ? 0 : req.after;
    need(after <= job.done);
    if (req.action !== "start")
      source(
        db,
        job.article,
        job.revision,
        job.target,
        job.provider,
        job.model,
      );
    let status = job.state;
    if (req.action === "pause" && (status === "queued" || status === "running"))
      status = "paused";
    if (
      (req.action === "resume" && status === "paused") ||
      (req.action === "retry" && status === "failed")
    )
      status = job.run ? "running" : "queued";
    if (status !== job.state)
      db.run(
        "UPDATE translation_jobs SET state=?,updated=? WHERE id=?",
        status,
        db.now(),
        id,
      );
    const paragraphs: string[] = [];
    if (after < job.done) {
      for (const row of db.rows(
        "SELECT first,content FROM translation_parts WHERE job=? AND first>=? ORDER BY first",
        id,
        after,
      ))
        paragraphs.push(...JSON.parse(db.open(row.content)));
      need(
        after + paragraphs.length === job.done,
        "翻訳の取得位置が一致しません",
        409,
      );
    }
    return {
      id,
      status,
      start: Math.max(0, job.target) + after,
      paragraphs,
      done: job.done,
      total: job.total,
    };
  });
}

export const nextTranslationSQL =
  "SELECT id FROM translation_jobs WHERE state='queued' ORDER BY updated,rowid LIMIT 1";
export function claimTranslation(db: Store, run: string) {
  const job = db.one(
    "UPDATE translation_jobs SET state='running', run=? WHERE id=(" +
      nextTranslationSQL +
      ") RETURNING id",
    run,
  );
  if (job) return { id: job.id };
}

// A run owns one batch. Resume from the committed prefix, never from a
// client cursor. A pause takes effect between calls, including during an outage.
export function failTranslation(db: Store, run: string) {
  db.run(
    "UPDATE translation_jobs SET state='failed',run=NULL,updated=? WHERE run=?",
    db.now(),
    run,
  );
}

export async function finishTranslation(
  db: Store,
  id: string,
  run: string,
  call: typeof invoke,
) {
  const job = db.one(
    "SELECT * FROM translation_jobs WHERE id=? AND run=?",
    id,
    run,
  );
  if (!job) return;
  try {
    const check = () =>
      source(
        db,
        job.article,
        job.revision,
        job.target,
        job.provider,
        job.model,
      );
    const article = check();
    const start = Math.max(0, job.target) + job.done;
    const lines = await translatePart(
      db,
      article,
      start,
      job.target >= 0 ? 1 : job.done === 0 ? 3 : 12,
      job.provider,
      job.model || undefined,
      { translationJob: id },
      call,
    );
    const done = job.done + lines.length;
    const bytes = job.bytes + Buffer.byteLength(JSON.stringify(lines));
    need(done <= job.total && bytes <= 512 * 1024);
    db.atomic(() => {
      check();
      const updated = db.run(
        "UPDATE translation_jobs SET run=NULL,done=?,bytes=?,updated=?,state=CASE WHEN ?=total THEN 'ready' WHEN state='paused' THEN 'paused' ELSE 'queued' END WHERE id=? AND run=? AND done=?",
        done,
        bytes,
        db.now(),
        done,
        id,
        run,
        job.done,
      );
      if (updated.changes)
        db.run(
          "INSERT INTO translation_parts(job,first,content) VALUES(?,?,?)",
          id,
          job.done,
          db.seal(JSON.stringify(lines)),
        );
    });
  } catch (error) {
    if (error instanceof Interrupted) throw error;
    failTranslation(db, run);
  }
}
