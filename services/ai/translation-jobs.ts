import { events, waitFor } from "./notifications.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Article,
  TranslationProgress,
} from "../../packages/contracts/api.ts";
import { need, Problem, type Store } from "../host/store.ts";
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
  db.run(
    "DELETE FROM saved_translations WHERE job IS NOT NULL AND job NOT IN (SELECT id FROM translation_jobs WHERE state IN ('queued','running'))",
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
    enabled(db).some((id) => id === provider),
    "翻訳の接続先を利用できません。AI の設定を確認してください",
    403,
  );
  return readableSource(db, articleId, revision, target);
}

// Ignore source code, links and numeric data. A few Japanese labels in
// otherwise foreign prose should not suppress a translation. Han alone may
// be Chinese, so use the proportion of kana among letters as the signal.
export function needsTranslationToJapanese(a: Article) {
  let letters = 0,
    kana = 0;
  for (const [i, text] of a.paragraphs.entries()) {
    if (a.codeBlocks?.[i] !== undefined) continue;
    const prose = text.replace(/https?:\/\/\S+/gu, "");
    letters += prose.match(/\p{L}/gu)?.length ?? 0;
    kana +=
      prose.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
    if (letters >= 6000) break;
  }
  return letters > 0 && kana * 20 < letters;
}

// The indexed inbox survives restarts and bursts of saves. Wait for full
// text and let an equivalent RSS job finish first, falling back if it fails.
export function scheduleSavedTranslation(db: Store) {
  const row =
    db.one(`SELECT q.* FROM saved_translations q INDEXED BY saved_waiting CROSS JOIN library l
    ON l.kind='articles' AND l.id=q.article
    WHERE q.job IS NULL
    AND coalesce(l.body->>'content','') NOT IN ('queued','fetching')
    AND NOT (coalesce(l.body->>'$.rss.status','') IN ('queued','running')
      AND l.body->>'$.rss.summaryOnly' IS NULL
      AND l.body->>'$.rss.provider'=q.provider AND l.body->>'$.rss.model' IS q.model
      AND coalesce(l.body->>'$.rss.reasoning','')=q.reasoning)
    ORDER BY q.rowid LIMIT 1`);
  if (!row) return;
  // Leave space for interactive translations, even on a large import.
  if (
    db.one(
      "SELECT count(*) n FROM translation_jobs WHERE state IN ('queued','running')",
    )!.n >= 4
  )
    return;
  db.atomic(() => {
    const target = profile(db.settings, "translation");
    const a = db.get("articles", row.article);
    const rss = a?.rss;
    if (
      a?.saved &&
      target &&
      target.provider === row.provider &&
      target.model === row.model &&
      (target.reasoning ?? "") === row.reasoning &&
      needsTranslationToJapanese(a) &&
      !(
        rss?.translation &&
        rss.provider === row.provider &&
        rss.model === row.model &&
        (rss.reasoning ?? "") === row.reasoning
      )
    ) {
      try {
        start(
          db,
          startInput.parse({
            action: "start",
            articleId: a.id,
            revision: a.revision,
            provider: target.provider,
            model: target.model,
          }),
          true,
        );
      } catch (err) {
        if (!(err instanceof Problem)) throw err;
        if (err.status === 429 || err.status === 409) return;
      }
    }
    db.run(
      "DELETE FROM saved_translations WHERE article=? AND job IS NULL",
      row.article,
    );
  });
}

// Explicit regeneration only replaces the matching full-text result. A
// running job is shared, and a paused job stays under the reader's control.
export function regenerateTranslation(db: Store, a: Article) {
  const target = profile(db.settings, "translation");
  if (!target || !needsTranslationToJapanese(a)) return false;
  const { provider, model, reasoning } = target;
  db.run(
    "DELETE FROM translation_jobs WHERE article=? AND revision=? AND provider=? AND model=? AND reasoning=? AND target=-1 AND state IN ('ready','failed') AND run IS NULL",
    a.id,
    a.revision,
    provider,
    model,
    reasoning ?? "",
  );
  db.run("DELETE FROM saved_translations WHERE article=?", a.id);
  start(
    db,
    startInput.parse({
      action: "start",
      articleId: a.id,
      revision: a.revision,
      provider,
      model,
    }),
  );
  return true;
}

function start(
  db: Store,
  input: z.infer<typeof startInput>,
  automatic = false,
) {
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
  if (current) {
    if (!automatic)
      db.run("DELETE FROM saved_translations WHERE job=?", current.id);
    return current.id;
  }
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
  if (automatic)
    db.run(
      "UPDATE saved_translations SET job=? WHERE article=?",
      id,
      articleId,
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
      article,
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
