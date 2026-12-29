import { events, waitFor } from "./notifications.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { TranslationProgress } from "../../packages/contracts/api.ts";
import { need, type Store } from "../host/store.ts";
import { checkSources, enabled, type invoke } from "./chat.ts";
import { profile, providers, matchingTranslation } from "./profiles.ts";
import { translatePart, translationRanges, together } from "./translate.ts";
import { Interrupted, TranslationPaused } from "./attempt.ts";

const startInput = z.strictObject({
  action: z.literal("start"),
  articleId: z.string().min(1),
  revision: z.int().positive(),
  provider: z.enum(providers),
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

function readableSource(
  db: Store,
  articleId: string,
  revision: number,
  target: number,
) {
  const article = db.article(articleId, revision);
  const paragraph = Math.max(0, target);
  need(article.paragraphs[paragraph], "翻訳する段落がありません", 422);
  checkSources(db, [article.sourceId]);
  return article;
}

function source(
  db: Store,
  articleId: string,
  revision: number,
  target: number,
  provider: string,
  model: string,
  reasoning: string,
) {
  need(
    matchingTranslation(db.settings, provider, model || undefined, reasoning),
    "翻訳設定が変わりました。同期してから翻訳を開き直してください",
    409,
  );
  need(
    enabled().some((id) => id === provider),
    "翻訳の接続先を利用できません。AI の設定を確認してください",
    403,
  );
  return readableSource(db, articleId, revision, target);
}

function start(db: Store, input: z.infer<typeof startInput>) {
  const {
    articleId,
    revision,
    provider,
    model = "",
    paragraph: target = -1,
  } = input;
  const reasoning = profile(db.settings, "translation")?.reasoning ?? "";
  const article = source(
    db,
    articleId,
    revision,
    target,
    provider,
    model,
    reasoning,
  );
  pruneTranslations(db);
  const current = db.one(
    "SELECT id FROM translation_jobs WHERE article=? AND revision=? AND provider=? AND model=? AND target=? AND reasoning=?",
    articleId,
    revision,
    provider,
    model,
    target,
    reasoning,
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
    "INSERT INTO translation_jobs(id,article,revision,provider,model,target,state,total,updated,reasoning) VALUES(?,?,?,?,?,?,'queued',?,?,?)",
    id,
    articleId,
    revision,
    provider,
    model,
    target,
    target < 0 ? article.paragraphs.length : 1,
    db.now(),
    reasoning,
  );
  return id;
}

// A sleeping phone can simply reconnect with its last committed cursor.
// Block only when caught up and revalidate access before returning fresh data.
export async function followTranslation(
  db: Store,
  body: unknown,
  validate: () => void,
) {
  const page = translationJob(db, body);
  if (
    (body as { action: string }).action !== "poll" ||
    page.paragraphs.length ||
    (page.status !== "running" && page.status !== "queued")
  )
    return page;
  await waitFor(page.id, 5000);
  validate();
  return translationJob(db, body);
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
    // A completed job addressed by ID only reads the saved text. Starting
    // or continuing inference still requires the exact authorized route.
    if (req.action !== "start" && job.state === "ready") {
      readableSource(db, job.article, job.revision, job.target);
    } else if (req.action !== "start") {
      source(
        db,
        job.article,
        job.revision,
        job.target,
        job.provider,
        job.model,
        job.reasoning,
      );
    }
    let status = job.state;
    if (req.action === "pause" && (status === "queued" || status === "running"))
      status = "paused";
    if (
      (req.action === "resume" && status === "paused") ||
      (req.action === "retry" && status === "failed")
    )
      status = job.run ? "running" : "queued";
    if (status !== job.state) {
      events.emit(id);
      db.run(
        "UPDATE translation_jobs SET state=?,updated=? WHERE id=?",
        status,
        db.now(),
        id,
      );
    }
    const paragraphs: string[] = [];
    if (after < job.done) {
      for (const row of db.rows(
        "SELECT first,content FROM translation_parts WHERE job=? AND first>=? AND first<? ORDER BY first",
        id,
        after,
        job.done,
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
      ") RETURNING id,done",
    run,
  );
  if (job) return { id: job.id, start: job.done };
}

// A run owns one window of up to three batches. Resume from the committed prefix, never from a
// client cursor. A pause takes effect between calls, including during an outage.
export function failTranslation(db: Store, run: string) {
  const job = db.one(
    "UPDATE translation_jobs SET state=CASE WHEN done=total THEN 'ready' ELSE 'failed' END,run=NULL,updated=? WHERE run=? RETURNING id",
    db.now(),
    run,
  );
  if (job) events.emit(job.id);
}

export async function finishTranslation(
  db: Store,
  id: string,
  run: string,
  call: typeof invoke,
  start: number,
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
        job.reasoning,
      );
    const article = check();
    const single = job.target >= 0;
    const base = Math.max(0, job.target);
    const ranges = translationRanges(
      article.paragraphs,
      base + start,
      single ? 1 : start === 0 ? 3 : 12,
      job.provider,
      single || !start ? 1 : 3,
    );
    // A later batch may already have succeeded before a retry or lease loss.
    // Never expose it across a hole, and never bill for it a second time.
    const saved = new Set(
      db
        .rows(
          "SELECT first FROM translation_parts WHERE job=? AND first>=?",
          id,
          start,
        )
        .map((r) => r.first),
    );
    await together(
      ranges.map(async (range) => {
        const first = range.start - base;
        if (saved.has(first)) return;
        const lines = await translatePart(
          db,
          article,
          range,
          job.provider,
          job.model || undefined,
          { translationJob: id },
          call,
        ).catch((error: unknown) => {
          if (!(error instanceof TranslationPaused)) throw error;
        });
        if (!lines) return;
        const text = JSON.stringify(lines);
        db.atomic(() => {
          check();
          const live = need(
            db.one(
              "SELECT done,bytes FROM translation_jobs WHERE id=? AND run=?",
              id,
              run,
            ),
          );
          const bytes = live.bytes + Buffer.byteLength(text);
          need(bytes <= 512 * 1024);
          db.run(
            "INSERT INTO translation_parts(job,first,content) VALUES(?,?,?)",
            id,
            first,
            db.seal(text),
          );
          // Only the front of the queue is visible to a reader, even mid-run.
          let done = live.done;
          if (first === done) {
            done += lines.length;
            for (const row of db.rows(
              "SELECT first,content FROM translation_parts WHERE job=? AND first>=? ORDER BY first",
              id,
              done,
            )) {
              if (row.first !== done) break;
              done += JSON.parse(db.open(row.content)).length;
            }
          }
          need(done <= job.total);
          db.run(
            "UPDATE translation_jobs SET done=?,bytes=?,updated=?,state=CASE WHEN total=? THEN 'ready' ELSE state END WHERE id=? AND run=?",
            done,
            bytes,
            db.now(),
            done,
            id,
            run,
          );
        });
        events.emit(id);
      }),
    );
    db.run(
      "UPDATE translation_jobs SET run=NULL,updated=?,state=CASE WHEN done=total THEN 'ready' WHEN state='paused' THEN 'paused' ELSE 'queued' END WHERE id=? AND run=?",
      db.now(),
      id,
      run,
    );
  } catch (error) {
    if (error instanceof Interrupted) throw error;
    failTranslation(db, run);
  }
}
