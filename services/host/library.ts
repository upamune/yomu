import {
  pendingRss,
  queueRss,
  reconcileRss,
  rssProvider,
} from "./auto-read.ts";
import { selectionChanged, allowedSource } from "./selection.ts";
import { intake, checkedText, checkIntake, checkBatch } from "./intake.ts";
import { enabled } from "../ai/chat.ts";
import { aiPatch, validateAI, providers, profile } from "../ai/profiles.ts";
import { z } from "zod";
import type {
  Article,
  Op,
  Source,
  Settings,
} from "../../packages/contracts/api.ts";
import { digest, Store, need, normalize, Problem } from "./store.ts";
import { engine, rules } from "./engine.ts";
import type { Feed } from "./parse.ts";
import { assignStories } from "./stories.ts";
import { saveLater, selectLater } from "./later.ts";
import { queue } from "../delivery/jobs.ts";

const day = 86400000;
const labels: Record<string, string> = {
  more: "読みたい",
  less: "今は違う",
  star: "手動スター",
  off: "手動解除",
  highlight: "手動強調",
  wiki: "Wiki 追加",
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
export function ingest(db: Store, source: Source, feed: Feed) {
  return db.atomic(() => {
    checkBatch(feed.items.length);
    let batchBytes = 0;
    const seen = new Map<string, string>();
    const rows = feed.items.flatMap((e) => {
      const key = e.guid || e.url || [e.published, e.author, e.title].join("|");
      const id = digest(source.id + "\0" + key);
      const data = {
        id,
        title: e.title.slice(0, 500) || "無題",
        url: e.url,
        paragraphs: checkedText(e.paragraphs),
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
      const hash = digest(encoded);
      if (seen.has(id)) {
        need(seen.get(id) === hash, "記事 ID が衝突しました", 409);
        return [];
      }
      seen.set(id, hash);
      return [{ id, data, e, hash }];
    });
    const known = new Map(
      db
        .rows(
          `
      SELECT r.id,r.version,r.digest,json_extract(r.body,'$.url') url
      FROM json_each(?) j JOIN revisions r ON r.id=j.value
      WHERE r.version=(SELECT max(version) FROM revisions WHERE id=j.value)
    `,
          JSON.stringify(rows.map((r) => r.id)),
        )
        .map((r) => [r.id, r]),
    );
    const actions = rules(
      rows.map(({ id, data, hash }) => {
        const prior = known.get(id);
        return {
          op: "revision" as const,
          low: prior?.version ?? 0,
          high: prior?.url && data.url && prior.url !== data.url ? 1 : 0,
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
        content:
          !source.single &&
          e.url &&
          (e.paragraphs.length === 0 ||
            (e.partial !== false &&
              e.paragraphs.length <= 3 &&
              e.paragraphs.join("").length < 900) ||
            /(?:…|\.\.\.|read more|続きを読む)\s*$/i.test(
              e.paragraphs.at(-1) || "",
            ))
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
const annotation = z.strictObject({
  id: z.string().min(1).max(100),
  revision: z.int().positive(),
  paragraph: z.int().nonnegative(),
  start: z.int().nonnegative(),
  quote: z.string().min(1).max(8000),
  note: z.string().max(4000),
  tags: z.array(z.string().trim().min(1).max(80)).max(24),
});
function clockField(op: Op) {
  if (op.field === "archive") return "saved";
  if (op.field !== "annotation") return op.field;
  return (
    "annotation:" +
    (typeof op.value === "string" ? op.value : annotation.parse(op.value).id)
  );
}
export const operation = z.strictObject({
  id: z.string().min(1).max(150),
  target: z.string().min(1).max(150),
  field: z.enum([
    "read",
    "saved",
    "archive",
    "annotation",
    "manual",
    "feedback",
    "tags",
    "muted",
    "folder",
    "sourceMuted",
    "blocked",
    "unsubscribe",
    "position",
  ]),
  value: z.union([
    annotation,
    z.boolean(),
    z.string().max(300),
    z.array(z.string().trim().min(1).max(300)).max(50),
    z.object({
      revision: z.int().positive(),
      paragraph: z.int().nonnegative(),
      offset: z.int().nonnegative(),
    }),
  ]),
  base: z.int().nonnegative(),
});
export function apply(db: Store, device: string, ops: Op[]) {
  return db.atomic(() => {
    const conflicts: Op[] = [];
    let changed = false;
    const parsed = ops.map((op) => operation.parse(op));
    const seen = new Map(
      db
        .rows(
          "SELECT id,conflict FROM operations WHERE device=? AND id IN (SELECT value FROM json_each(?))",
          device,
          JSON.stringify(parsed.map((o) => o.id)),
        )
        .map((row) => [row.id, row]),
    );
    const targets = parsed.filter((o) => !seen.has(o.id)).map((o) => o.target);
    const articles = db.many("articles", targets);
    const saveSettings = parsed.some(
      (o) => o.field === "saved" && o.value === true,
    )
      ? db.settings
      : undefined;
    const sources = db.many("sources", targets);
    const scopes = new Set<Source>();
    const olderPositions = parsed.flatMap(({ id, field, target, value }) =>
      (field === "position" || field === "annotation") &&
      !seen.has(id) &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      articles.get(target)?.revision !== value.revision
        ? [{ id: target, revision: value.revision }]
        : [],
    );
    const revisions = new Map<string, string[]>(
      olderPositions.length
        ? db
            .rows(
              `SELECT r.id,r.version,r.body FROM json_each(?) p JOIN revisions r
      ON r.id=json_extract(p.value,'$.id') AND r.version=json_extract(p.value,'$.revision')`,
              JSON.stringify(olderPositions),
            )
            .map(
              (r) =>
                [
                  r.id + "/" + r.version,
                  JSON.parse(r.body).paragraphs,
                ] as const,
            )
        : [],
    );
    const clocks = new Map(
      db
        .rows(
          "SELECT id,field,version FROM clocks WHERE id IN (SELECT value FROM json_each(?))",
          JSON.stringify(targets),
        )
        .map((r) => [r.id + "/" + r.field, r.version]),
    );
    // Resolve stale edits in one IPC round trip. If a previous operation
    // in this batch advanced the same field, re-evaluate with the new clock.
    const stale = parsed.filter(
      (o) =>
        !seen.has(o.id) &&
        (clocks.get(o.target + "/" + clockField(o)) ?? 0) > o.base,
    );
    const comparisons = stale.map((o) => ({
      op: "merge" as const,
      low: o.base,
      high: clocks.get(o.target + "/" + clockField(o))!,
      left: o.field,
      right: String(o.value),
    }));
    const decisions = rules(comparisons);
    const preflight = new Map(
      stale.map((o, i) => [
        o,
        { clock: comparisons[i].high, decision: decisions[i] },
      ]),
    );
    // Archive and note edits from one offline queue are ordered. Only
    // compare their base with work committed before this batch.
    const beforeBatch = new Map(clocks);
    for (const op of parsed) {
      const { id, target, field, base, value } = op;
      const prior = seen.get(id);
      if (prior) {
        if (prior.conflict) conflicts.push(op);
        continue;
      }
      seen.set(id, { id, conflict: 0 });
      db.run("INSERT INTO operations VALUES(?,?,0)", device, id);
      if (["folder", "sourceMuted", "blocked", "unsubscribe"].includes(field)) {
        const s = need(sources.get(target));
        if (field === "folder") {
          const names = [
            ...new Set(
              Array.isArray(value) ? value : [z.string().trim().parse(value)],
            ),
          ].filter(Boolean);
          s.folder = names[0] ?? "";
          s.extraFolders = names.slice(1);
        } else if (field === "blocked") s.blocked = z.boolean().parse(value);
        else if (field === "sourceMuted") s.muted = z.boolean().parse(value);
        else {
          need(value === true);
          s.status = "停止";
          db.run("DELETE FROM polls WHERE id=?", target);
        }
        db.put("sources", s);
        if (!allowedSource(s))
          db.run("DELETE FROM article_selections WHERE source=?", s.id);
        if (field !== "sourceMuted") scopes.add(s);
        continue;
      }
      const a = need(articles.get(target), "記事が見つかりません", 404);
      if (
        (field === "read" || field === "saved" || field === "muted") &&
        a[field] === value &&
        base < a.version
      )
        continue;
      const key = clockField(op);
      const clock =
        (field === "archive" || field === "annotation"
          ? beforeBatch
          : clocks
        ).get(target + "/" + key) ?? 0;
      const checked = preflight.get(op);
      const merge =
        clock > base
          ? checked && checked.clock === clock
            ? checked.decision
            : rules([
                {
                  op: "merge",
                  low: base,
                  high: clock,
                  left: field,
                  right: String(value),
                },
              ])[0]
          : "apply";
      if (
        base > a.version ||
        merge !== "apply" ||
        (field === "archive" &&
          (!a.saved || (!a.read && (clocks.get(target + "/read") ?? 0) > base)))
      ) {
        conflicts.push(op);
        seen.set(id, { id, conflict: 1 });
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
        case "annotation": {
          const mark =
            typeof value === "string" ? undefined : annotation.parse(value);
          const items = (a.highlights ?? []).filter(
            (x) => x.id !== (mark?.id ?? value),
          );
          if (mark) {
            const text = (
              mark.revision === a.revision
                ? a.paragraphs
                : revisions.get(target + "/" + mark.revision)
            )?.[mark.paragraph];
            need(
              text?.slice(mark.start, mark.start + mark.quote.length) ===
                mark.quote && mark.quote.trim(),
              "引用が本文と一致しません",
              422,
            );
            const old = a.highlights?.find((x) => x.id === mark.id);
            if (old)
              need(
                old.revision === mark.revision &&
                  old.start === mark.start &&
                  old.paragraph === mark.paragraph &&
                  old.quote === mark.quote,
              );
            items.push({ ...mark, tags: [...new Set(mark.tags)] });
          }
          a.highlights = items;
          break;
        }
        case "archive": {
          need(value === true && a.saved);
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
          a.saved = false;
          clocks.set(target + "/read", a.version + 1);
          db.run(
            "REPLACE INTO clocks VALUES(?,?,?)",
            target,
            "read",
            a.version + 1,
          );
          break;
        }
        case "position": {
          const pos = z
            .object({ revision: z.int(), paragraph: z.int(), offset: z.int() })
            .parse(value);
          need(
            a.revision === pos.revision ||
              revisions.has(target + "/" + pos.revision),
            "版が見つかりません",
            404,
          );
          a.position = pos;
          break;
        }
        case "manual":
          a.manual = z
            .enum(["inherit", "star", "highlight", "off"])
            .parse(value);
          signal(db, a, field, a.manual);
          changed = true;
          break;
        case "feedback":
          signal(db, a, field, z.enum(["more", "less", "clear"]).parse(value));
          changed = true;
          break;
        case "tags":
          a.tags = [...new Set(z.array(z.string().max(100)).parse(value))];
          db.index(a);
          changed = true;
          break;
        case "saved": {
          const yes = z.boolean().parse(value);
          const automatic = a.reading?.score !== undefined;
          if (yes === a.saved && !(a.reading?.archivedAt !== undefined && !yes))
            continue;
          if (yes) saveLater(db, a, need(saveSettings));
          else {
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
            signal(db, a, field, yes ? "saved" : undefined);
            changed = true;
          }
          break;
        }
        case "read":
        case "muted":
          a[field] = z.boolean().parse(value);
          break;
      }
      a.version++;
      clocks.set(target + "/" + key, a.version);
      db.run("REPLACE INTO clocks VALUES(?,?,?)", target, key, a.version);
      db.put("articles", a);
    }
    if (scopes.size && db.settings.rss?.provider)
      reconcileRss(db, db.settings, false, [...scopes]);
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
  times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).max(48),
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
      provider: z.enum(["", ...providers]),
      feeds: z.array(z.string().min(1).max(150)).max(1000),
      folders: z.array(z.string().min(1).max(300)).max(500),
    }),
    prepareUnread: z.boolean(),
    later: z.strictObject({
      minimum: z.union([z.literal(0), z.literal(55), z.literal(80)]),
      provider: z.enum(["", ...providers]),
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
      before?.provider !== after?.provider || before?.model !== after?.model
    );
  });
}
export function configure(db: Store, body: unknown) {
  const { prepareUnread, ...patch } = settingsPatch.parse(body);
  need(!prepareUnread || patch.rss?.provider);
  return db.atomic(() => {
    const old = db.settings;
    if (patch.ai) patch.ai = validateAI(patch.ai, old.ai, enabled());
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
