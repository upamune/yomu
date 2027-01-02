import { withNotes } from "./chapters.ts";
import { samePermalink } from "./medium.ts";
import { reconcileFeed } from "./join-feed.ts";
import {
  pendingRss,
  queueRss,
  reconcileRss,
  rssProvider,
} from "./auto-read.ts";
import { selectionChanged, allowedSource } from "./selection.ts";
import {
  intake,
  checkedText,
  checkIntake,
  checkBatch,
  endsInExcerpt,
} from "./intake.ts";
import { enabled } from "../ai/chat.ts";
import {
  aiPatch,
  validateAI,
  generalProviders,
  profile,
} from "../ai/profiles.ts";
import { z } from "zod";
import type {
  Article,
  Source,
  Settings,
} from "../../packages/contracts/api.ts";
import type {
  ArticleOp,
  Op,
  SourceOp,
} from "../../packages/contracts/operations.ts";
import { digest, Store, need, normalize, Problem } from "./store.ts";
import { engine, rules } from "./engine.ts";
import type { Feed } from "./parse.ts";
import { socialLink } from "./social.ts";
import { assignStories } from "./stories.ts";
import { cancelSavedTranslations, saveLater, selectLater } from "./later.ts";
import { queue } from "../delivery/jobs.ts";

const day = 86400000;
const labels: Record<string, string> = {
  more: "読みたい",
  less: "今は違う",
  star: "手動スター",
  off: "手動解除",
  highlight: "手動強調",
  saved: "保存",
};
export function signal(db: Store, a: Article, action: string, kind?: string) {
  db.run("DELETE FROM signals WHERE id=? AND action=?", a.id, action);
  if (kind && Object.hasOwn(labels, kind))
    db.run(
      "INSERT INTO signals VALUES(?,?,?,?,?,?)",
      a.id,
      action,
      kind,
      a.sourceId,
      JSON.stringify(a.tags.map(normalize)),
      db.now(),
    );
}
export function rescore(db: Store, articles = db.all("articles")) {
  const { days, enabled } = db.settings;
  const now = db.now();
  db.run("DELETE FROM signals WHERE at<?", now - 180 * day);
  const signals = db
    .rows("SELECT * FROM signals ORDER BY at DESC,id,action")
    .map((e) => ({
      kind: e.kind,
      id: e.id,
      source: e.source,
      topics: JSON.parse(e.topics) as string[],
      age: Math.max(0, (now - e.at) / day),
    }));
  // Project the same retained signals into sync, including expiry and history clears.
  const votes = new Map<string, Article["feedback"]>();
  for (const { id, kind } of signals) {
    if (kind === "more" || kind === "less") votes.set(id, kind);
  }
  for (let start = 0; start < articles.length; start += 1000) {
    const batch = articles.slice(start, start + 1000);
    const output = engine(
      "score",
      {
        enabled,
        days,
        signals,
        articles: batch.map((a) => ({
          id: a.id,
          source: a.sourceId,
          manual: a.manual,
          topics: a.tags.map(normalize),
        })),
      },
      z
        .array(
          z.object({
            score: z.int().min(0).max(100),
            level: z.enum(["star", "highlight", "off"]),
            reason: z.int().min(-1).lt(signals.length),
          }),
        )
        .length(batch.length),
    );
    batch.forEach((a, i) => {
      const { score, level, reason: index } = output[i];
      const s = signals[index];
      const reason =
        a.manual !== "inherit"
          ? "手動で指定"
          : !enabled
            ? "自動判定は停止中"
            : s
              ? (a.tags.find((t) => s.topics.includes(normalize(t))) ||
                  a.source) +
                " の「" +
                labels[s.kind] +
                "」"
              : "評価履歴なし";
      const feedback = votes.get(a.id);
      if (
        a.score !== score ||
        a.level !== level ||
        a.reason !== reason ||
        a.feedback !== feedback
      )
        db.put(
          "articles",
          Object.assign(a, { score, level, reason, feedback }),
        );
    });
  }
}
export function ingest(
  db: Store,
  source: Source,
  feed: Feed,
  selectedId?: string,
) {
  return db.atomic(() => {
    checkBatch(feed.items.length);
    let batchBytes = 0;
    const seen = new Map<string, string>();
    const incoming = feed.items.flatMap((e) => {
      const key = e.guid || e.url || [e.published, e.author, e.title].join("|");
      const id = digest(source.id + "\0" + key);
      const data = {
        id,
        title: e.title.slice(0, 500) || "無題",
        url: e.url,
        paragraphs: checkedText(e.paragraphs),
        video: e.video,
        quotedPost: e.quotedPost,
        episode: e.episode,
        inserts: e.inserts,
        headings: e.headings,
        codeBlocks: e.codeBlocks,
        image: e.image,
        attachments: e.attachments,
        author: e.author,
      };
      const encoded = JSON.stringify(data);
      batchBytes += Buffer.byteLength(encoded);
      need(
        batchBytes <= intake.batchBytes,
        "一度に取得する記事の容量が大きすぎます",
        413,
      );
      // Syntax colours are derived. They must not create a new article revision.
      const hash = digest(encoded);
      if (seen.has(id)) {
        need(seen.get(id) === hash, "記事 ID が衝突しました", 409);
        return [];
      }
      seen.set(id, hash);
      return [{ id, data: { ...data, syntax: e.syntax }, e, hash }];
    });
    const { known, keep: rows } = reconcileFeed(
      db,
      source,
      incoming,
      selectedId,
    );
    const actions = rules(
      rows.map(({ id, data, hash }) => {
        const prior = known.get(id);
        return {
          op: "revision" as const,
          low: prior?.version ?? 0,
          high:
            prior?.url && data.url && !samePermalink(prior.url, data.url)
              ? 1
              : 0,
          left: hash,
          right: prior?.digest || "",
        };
      }),
    );
    const previous = db.many(
      "articles",
      rows.filter((_, i) => actions[i] === "update").map((r) => r.id),
    );
    const changed: Article[] = [];
    const fresh: Article[] = [];
    const versions: {
      id: string;
      revision: number;
      hash: string;
      body: string;
    }[] = [];
    let bytes = 0;
    rows.forEach(({ id, data, e, hash }, i) => {
      const decision = actions[i];
      if (decision === "same") return;
      need(
        decision === "new" || decision === "update",
        "記事 ID が衝突しました",
        409,
      );
      if (data.episode) {
        const episode = withNotes(data.episode, data.paragraphs);
        if (episode !== data.episode) {
          const extra =
            Buffer.byteLength(JSON.stringify(episode)) -
            Buffer.byteLength(JSON.stringify(data.episode));
          if (batchBytes + extra <= intake.batchBytes) {
            batchBytes += extra;
            data.episode = episode;
          }
        }
      }
      // Give the text of every item priority over optional colour spans.
      if (data.syntax) {
        const extra =
          Buffer.byteLength(JSON.stringify({ syntax: data.syntax })) - 1;
        if (batchBytes + extra <= intake.batchBytes) batchBytes += extra;
        else data.syntax = undefined;
      }
      const old = decision === "update" ? need(previous.get(id)) : undefined;
      const revision = (old?.revision || 0) + 1;
      const a: Article = {
        sourceId: source.id,
        source: source.title,
        manual: "inherit",
        score: 30,
        reason: "",
        level: "off",
        read: false,
        saved: false,
        muted: false,
        tags: [...new Set(e.tags)].slice(0, 50).map((t) => t.slice(0, 100)),
        published: e.published || db.now(),
        ...old,
        ...data,
        speech: undefined,
        speechSeconds: undefined,
        played:
          old?.episode?.audio === data.episode?.audio ? old?.played : undefined,
        content: e.episode
          ? e.episode.transcriptUrl
            ? old?.saved
              ? "queued"
              : "partial"
            : "full"
          : !source.single &&
              e.url &&
              ((URL.canParse(e.url) && socialLink(e.url, false)) ||
                e.paragraphs.length === 0 ||
                (e.partial !== false &&
                  e.paragraphs.length <= 3 &&
                  e.paragraphs.join("").length < 900) ||
                endsInExcerpt(e.paragraphs))
            ? old?.saved
              ? "queued"
              : "partial"
            : undefined,
        reading:
          old?.reading?.archivedAt !== undefined
            ? old.reading
            : old?.reading && { ...old.reading, brief: undefined },
        revision,
        version: (old?.version || 0) + 1,
      };
      if (old?.speechSeconds !== undefined)
        db.run("DELETE FROM speech_parts WHERE article=?", a.id);
      changed.push(a);
      const body = JSON.stringify({ ...data, revision });
      bytes += Buffer.byteLength(body);
      versions.push({ id, revision, hash, body });
      if (!old) fresh.push(a);
    });
    checkIntake(db, source.id, fresh.length, versions.length, bytes);
    for (const v of versions)
      db.run(
        "INSERT INTO revisions VALUES(?,?,?,?,?)",
        v.id,
        v.revision,
        v.hash,
        v.body,
        db.now(),
      );
    if (!changed.length) return 0;
    cancelSavedTranslations(
      db,
      changed.filter((a) => a.saved).map((a) => a.id),
    );
    assignStories(db, changed);
    const settings = db.settings;
    const provider = rssProvider(settings, source);
    for (const a of changed) {
      delete a.rss;
      if (provider) queueRss(a, provider);
      db.put("articles", a);
      db.index(a);
    }
    if (!fresh.length || source.single) return fresh.length;
    rescore(db, fresh);
    selectLater(db, source, fresh, settings);
    const sources = new Map([[source.id, source]]);
    for (const a of fresh) {
      if (a.duplicateOf) continue;
      db.run(
        "INSERT INTO events(id,kind,at) VALUES(?,'new',?)",
        a.id,
        db.now(),
      );
      queue(db, "instant", a.id, a.title, [a], settings, sources);
    }
    return fresh.length;
  });
}
function isSourceOp(op: Op): op is SourceOp {
  return (
    op.field === "folder" ||
    op.field === "blocked" ||
    op.field === "sourceMuted" ||
    op.field === "unsubscribe"
  );
}

function clockField(op: ArticleOp) {
  if (op.field === "archive") return "saved";
  if (op.field !== "annotation" && op.field !== "memo") return op.field;
  return (
    op.field + ":" + (typeof op.value === "string" ? op.value : op.value.id)
  );
}

// Article edits have a clock per field (per ID for highlights and memos). Subscriptions
// never compete for an article version or enter the conflict queue.
function editClocks(db: Store, device: string, ops: ArticleOp[]) {
  const current = new Map<string, number>();
  if (ops.length) {
    // A player can enqueue the next checkpoint before the previous upload's
    // acknowledgement. Only a different (or unknown) writer competes with it.
    const rows = db.rows<{ id: string; field: string; version: number }>(
      `SELECT id,field,version FROM clocks
       WHERE id IN (SELECT value FROM json_each(?))
         AND (field <> 'played' OR writer IS NOT ?)`,
      JSON.stringify(ops.map((o) => o.target)),
      device,
    );
    for (const r of rows) current.set(r.id + "/" + r.field, r.version);
  }
  // Archive and annotation edits in one offline queue are ordered.
  const initial = new Map(current);
  function clock(op: ArticleOp) {
    const map =
      op.field === "archive" ||
      op.field === "annotation" ||
      op.field === "memo" ||
      op.field === "played"
        ? initial
        : current;
    return map.get(op.target + "/" + clockField(op)) ?? 0;
  }
  const comparison = (op: ArticleOp, high: number) => ({
    op: "merge" as const,
    low: op.base,
    high,
    left: op.field,
    right: op.field === "memo" ? "" : String(op.value),
  });
  // One Blood call for stale edits. Recheck only clocks changed by this batch.
  const stale = ops.filter((o) => clock(o) > o.base);
  const decisions = rules(stale.map((o) => comparison(o, clock(o))));
  const checked = new Map(
    stale.map((o, i) => [o, { clock: clock(o), decision: decisions[i] }]),
  );
  function write(id: string, field: string, version: number) {
    current.set(id + "/" + field, version);
    db.run(
      "REPLACE INTO clocks(id,field,version,writer) VALUES(?,?,?,?)",
      id,
      field,
      version,
      field === "played" ? device : null,
    );
  }
  return {
    accepts(a: Article, op: ArticleOp) {
      if (op.base > a.version) return false;
      if (
        op.field === "archive" &&
        (!a.saved || (!a.read && (current.get(a.id + "/read") ?? 0) > op.base))
      )
        return false;
      const high = clock(op);
      if (high <= op.base) return true;
      const prior = checked.get(op);
      const decision =
        prior?.clock === high
          ? prior.decision
          : rules([comparison(op, high)])[0];
      return decision === "apply";
    },
    advance(op: ArticleOp, version: number) {
      if (op.field === "archive") write(op.target, "read", version);
      write(op.target, clockField(op), version);
    },
  };
}

export function apply(db: Store, device: string, ops: Op[]) {
  return db.atomic(() => {
    const conflicts: ArticleOp[] = [];
    let changed = false;
    const seen = new Map(
      db
        .rows<{ id: string; conflict: number }>(
          "SELECT id,conflict FROM operations WHERE device=? AND id IN (SELECT value FROM json_each(?))",
          device,
          JSON.stringify(ops.map((o) => o.id)),
        )
        .map((row) => [row.id, row.conflict]),
    );
    // Fetch only the kinds touched by new edits. Replays need no article bodies.
    const articleOps: ArticleOp[] = [];
    const sourceIds = new Set<string>();
    for (const op of ops) {
      if (seen.has(op.id)) continue;
      if (isSourceOp(op)) sourceIds.add(op.target);
      else articleOps.push(op);
    }
    const read = db.articles(
      articleOps.map(({ field, value, target }) => ({
        articleId: target,
        revision:
          (field === "annotation" || field === "position") &&
          typeof value !== "string"
            ? value.revision
            : undefined,
      })),
    );
    const saveSettings = articleOps.some(
      (o) => o.field === "saved" && o.value === true,
    )
      ? db.settings
      : undefined;
    const sources = db.many("sources", sourceIds);
    const scopes = new Set<Source>();
    const clocks = editClocks(db, device, articleOps);
    for (const op of ops) {
      const { id, target } = op;
      const prior = seen.get(id);
      if (prior !== undefined) {
        if (prior && !isSourceOp(op)) conflicts.push(op);
        continue;
      }
      seen.set(id, 0);
      db.run("INSERT INTO operations VALUES(?,?,0)", device, id);
      if (isSourceOp(op)) {
        const { field, value } = op;
        const s = need(sources.get(target));
        if (field === "folder") {
          [s.folder = "", ...s.extraFolders] = new Set(value);
        } else if (field === "blocked") s.blocked = value;
        else if (field === "sourceMuted") s.muted = value;
        else {
          s.status = "停止";
          db.run("DELETE FROM polls WHERE id=?", target);
        }
        db.put("sources", s);
        if (!allowedSource(s))
          db.run("DELETE FROM article_selections WHERE source=?", s.id);
        if (field !== "sourceMuted") scopes.add(s);
        continue;
      }
      const { field, value, base } = op;
      const a = read(target);
      if (
        (field === "read" ||
          field === "saved" ||
          field === "muted" ||
          field === "played") &&
        a[field] === value &&
        base < a.version
      )
        continue;
      if (!clocks.accepts(a, op)) {
        conflicts.push(op);
        seen.set(id, 1);
        db.run(
          "UPDATE operations SET conflict=1 WHERE device=? AND id=?",
          device,
          id,
        );
        db.run(
          "INSERT INTO conflicts VALUES(?,?,?)",
          device,
          JSON.stringify(op),
          db.now(),
        );
        continue;
      }
      switch (field) {
        case "played":
          need(a.episode, "音声がありません");
          a.played = value;
          break;
        case "memo": {
          const key = typeof value === "string" ? value : value.id;
          const items = a.memos ?? [];
          const old = items.find((i) => i.id === key);
          if (typeof value === "string")
            a.memos = items.filter((i) => i.id !== key);
          else if (old) {
            need(
              old.kind === value.kind && old.createdAt === value.createdAt,
              "メモの作成情報は変更できません",
              422,
            );
            old.text = value.text;
          } else a.memos = [value, ...items];
          break;
        }
        case "annotation": {
          const mark = typeof value === "string" ? undefined : value;
          const items = (a.highlights ?? []).filter(
            (x) => x.id !== (mark?.id ?? value),
          );
          if (mark) {
            if (mark.seconds !== undefined)
              need(read(target, mark.revision).episode, "音声のない記事です");
            const original = read(target, mark.revision).paragraphs[
              mark.paragraph
            ];
            const text = mark.translation ?? original;
            need(
              original &&
                text.startsWith(mark.quote, mark.start) &&
                mark.quote.trim(),
              "引用が本文と一致しません",
              422,
            );
            const old = a.highlights?.find((x) => x.id === mark.id);
            if (old)
              need(
                old.revision === mark.revision &&
                  old.start === mark.start &&
                  old.seconds === mark.seconds &&
                  old.paragraph === mark.paragraph &&
                  old.quote === mark.quote &&
                  old.translation === mark.translation,
              );
            items.push({
              ...mark,
              createdAt: old?.createdAt ?? mark.createdAt ?? db.now(),
              tags: [...new Set(mark.tags)],
            });
          }
          a.highlights = items;
          break;
        }
        case "archive": {
          const reading = a.reading ?? { at: db.now() };
          a.reading = {
            ...reading,
            archivedAt: db.now(),
            revision: a.revision,
            brief:
              reading.brief?.status === "ready" ? reading.brief : undefined,
          };
          if (
            !pendingRss(a) &&
            (a.content === "queued" || a.content === "fetching")
          )
            a.content = "excerpt";
          a.read = true;
          cancelSavedTranslations(db, [a.id]);
          a.saved = false;
          break;
        }
        case "position":
          read(target, value.revision); // Require a known version even if its body expired.
          a.position = value;
          break;
        case "manual":
          a.manual = value;
          signal(db, a, field, value);
          changed = true;
          break;
        case "feedback":
          signal(db, a, field, value);
          changed = true;
          break;
        case "tags":
          a.tags = [...new Set(value)];
          db.index(a);
          changed = true;
          break;
        case "saved": {
          const automatic = a.reading?.score !== undefined;
          if (
            value === a.saved &&
            (value || a.reading?.archivedAt === undefined)
          )
            continue;
          if (value) saveLater(db, a, need(saveSettings));
          else {
            cancelSavedTranslations(db, [a.id]);
            a.saved = false;
            if (
              !pendingRss(a) &&
              (a.content === "queued" || a.content === "fetching")
            )
              a.content = "partial";
            a.reading = undefined;
          }
          // Automatic entries never created a signal. Finishing one should
          // not cause a rescore of the entire library.
          if (!automatic) {
            signal(db, a, field, value ? "saved" : undefined);
            changed = true;
          }
          break;
        }
        case "read":
        case "muted":
          a[field] = value;
          break;
      }
      a.version++;
      clocks.advance(op, a.version);
      db.put("articles", a);
    }
    if (scopes.size) {
      const settings = db.settings;
      if (settings.rss?.provider)
        reconcileRss(db, settings, false, [...scopes]);
    }
    if (changed) rescore(db);
    return { conflicts };
  });
}
const route = z.strictObject({
  enabled: z.boolean(),
  mode: z.enum(["instant", "edition"]),
  filter: z.enum(["stars", "picks", "all"]),
});
const schedule = {
  times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).max(1),
  weekdays: z.array(z.int().min(0).max(6)).max(7),
  zone: z
    .string()
    .max(100)
    .refine((s) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: s });
        return true;
      } catch {
        return false;
      }
    }),
};
export const settingsPatch = z
  .strictObject({
    ...schedule,
    ai: aiPatch,
    rss: z.strictObject({
      provider: z.enum(["", ...generalProviders]),
      feeds: z.array(z.string().min(1).max(150)).max(1000),
      folders: z.array(z.string().min(1).max(300)).max(500),
    }),
    prepareUnread: z.boolean(),
    later: z.strictObject({
      minimum: z.union([z.literal(0), z.literal(55), z.literal(80)]),
      provider: z.enum(["", ...generalProviders]),
    }),
    days: z.union([z.literal(7), z.literal(21), z.literal(60)]),
    enabled: z.boolean(),
    searches: z.array(z.string().max(300)).max(200),
    email: route,
    webhook: route,
    providers: z.array(z.string()).optional(),
  })
  .partial();
export const schedulePatch = z.strictObject(schedule).partial();
function rssChanged(old: Settings, next: Settings) {
  return (["rssSummary", "rssTranslation"] as const).some((use) => {
    const before = profile(old, use),
      after = profile(next, use);
    return (
      before?.provider !== after?.provider ||
      before?.model !== after?.model ||
      before?.reasoning !== after?.reasoning
    );
  });
}
export function configure(db: Store, body: unknown) {
  const { prepareUnread, ...patch } = settingsPatch.parse(body);
  need(!prepareUnread || patch.rss?.provider);
  return db.atomic(() => {
    const old = db.settings;
    if (patch.ai) patch.ai = validateAI(patch.ai, old.ai, enabled(db));
    db.settings = { ...old, ...patch, providers: old.providers };
    if (selectionChanged(old, db.settings))
      db.run("DELETE FROM article_selections");
    if (
      patch.rss ||
      (patch.ai && old.rss?.provider && rssChanged(old, db.settings))
    )
      reconcileRss(db, db.settings, prepareUnread);
    if (patch.enabled !== undefined || patch.days) rescore(db);
    return db.settings;
  });
}
export function sample(db: Store) {
  return db.atomic(() => {
    const id =
      db.one(
        "SELECT id FROM evaluations WHERE wanted IS NULL ORDER BY at LIMIT 1",
      )?.id ??
      need(
        db.one(
          "SELECT id FROM library WHERE kind='articles' AND body IS NOT NULL AND id NOT IN (SELECT id FROM evaluations) ORDER BY random() LIMIT 1",
        )?.id,
        "未評価の記事がありません",
        404,
      );
    const a = db.article(id);
    db.run(
      "INSERT OR IGNORE INTO evaluations VALUES(?,?,?,?,?,NULL)",
      id,
      db.now(),
      a.published,
      a.score,
      a.level,
    );
    return { id, title: a.title, source: a.source };
  });
}
export function metrics(db: Store) {
  const groups = Map.groupBy(
    db.rows(
      "SELECT *,strftime('%G-W%V',at/1000,'unixepoch') week FROM evaluations WHERE wanted IS NOT NULL ORDER BY published DESC",
    ),
    (e) => e.week,
  );
  return {
    weeks: [...groups].map(([week, rows]) => {
      const picks = rows.filter((e) => e.level === "star"),
        hits = picks.filter((e) => e.wanted).length;
      const wanted = rows.filter((e) => e.wanted);
      return {
        week,
        count: rows.length,
        precision: hits / (picks.length || 1),
        miss:
          wanted.filter((e) => e.level === "off").length / (wanted.length || 1),
        lift:
          (hits - rows.slice(0, picks.length).filter((e) => e.wanted).length) /
          (picks.length || 1),
      };
    }),
  };
}
