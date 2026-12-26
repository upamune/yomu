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
import { story } from "./stories.ts";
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
      if (a.score !== score || a.level !== level || a.reason !== reason)
        db.put("articles", { ...a, score, level, reason });
    });
  }
}
export function ingest(db: Store, source: Source, feed: Feed) {
  return db.atomic(() => {
    const seen = new Map<string, string>();
    const rows = feed.items.flatMap((e) => {
      const key = e.guid || e.url || [e.published, e.author, e.title].join("|");
      const id = digest(source.id + "\0" + key);
      const data = {
        id,
        title: e.title.slice(0, 500) || "無題",
        url: e.url,
        paragraphs: e.paragraphs,
        image: e.image,
        attachments: e.attachments,
        author: e.author,
      };
      const hash = digest(JSON.stringify(data));
      if (seen.has(id)) {
        need(seen.get(id) === hash, "記事 ID が衝突しました", 409);
        return [];
      }
      seen.set(id, hash);
      const old = db.get("articles", id);
      const prior = db.one(
        "SELECT digest FROM revisions WHERE id=? AND version=?",
        id,
        old?.revision ?? 0,
      );
      return [{ id, data, e, hash, old, prior }];
    });
    const actions = rules(
      rows.map(({ old, data, hash, prior }) => ({
        op: "revision",
        low: old?.revision ?? 0,
        high: old?.url && data.url && old.url !== data.url ? 1 : 0,
        left: hash,
        right: prior?.digest || "",
      })),
    );
    const fresh: Article[] = [];
    rows.forEach(({ id, data, e, hash, old }, i) => {
      const decision = actions[i];
      if (decision === "same") return;
      need(
        decision === "new" || decision === "update",
        "記事 ID が衝突しました",
        409,
      );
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
        revision,
        version: (old?.version || 0) + 1,
      };
      a.storyId = story(db, a);
      db.run(
        "INSERT INTO revisions VALUES(?,?,?,?,?)",
        id,
        revision,
        hash,
        JSON.stringify({ ...data, revision }),
        db.now(),
      );
      db.put("articles", a);
      db.index(a);
      if (!old) fresh.push(a);
    });
    rescore(db, fresh);
    for (const a of fresh) {
      db.run(
        "INSERT INTO events(id,kind,at) VALUES(?,'new',?)",
        a.id,
        db.now(),
      );
      queue(db, "instant", a.id, a.title, [db.article(a.id)], db.settings);
    }
    return fresh.length;
  });
}
export const operation = z.strictObject({
  id: z.string().min(1).max(150),
  target: z.string().min(1).max(150),
  field: z.enum([
    "read",
    "saved",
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
    for (const raw of ops) {
      const op = operation.parse(raw);
      const { id, target, field, base, value } = op;
      const prior = db.one(
        "SELECT conflict FROM operations WHERE device=? AND id=?",
        device,
        id,
      );
      if (prior) {
        if (prior.conflict) conflicts.push(op);
        continue;
      }
      db.run("INSERT INTO operations VALUES(?,?,0)", device, id);
      if (["folder", "sourceMuted", "blocked", "unsubscribe"].includes(field)) {
        const s = need(db.get("sources", target));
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
        continue;
      }
      const a = db.article(target);
      if (
        (field === "read" || field === "saved" || field === "muted") &&
        a[field] === value &&
        base < a.version
      )
        continue;
      const clock =
        db.one(
          "SELECT version FROM clocks WHERE id=? AND field=?",
          target,
          field,
        )?.version ?? 0;
      if (
        base > a.version ||
        (clock > base &&
          rules([
            {
              op: "merge",
              low: base,
              high: clock,
              left: field,
              right: String(value),
            },
          ])[0] !== "apply")
      ) {
        conflicts.push(op);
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
        case "position": {
          const pos = z
            .object({ revision: z.int(), paragraph: z.int(), offset: z.int() })
            .parse(value);
          db.article(target, pos.revision);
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
          if (yes && !a.saved)
            db.run(
              "INSERT INTO events(id,kind,at) VALUES(?,'saved',?)",
              a.id,
              db.now(),
            );
          a.saved = yes;
          signal(db, a, field, yes ? "saved" : undefined);
          changed = true;
          break;
        }
        case "read":
        case "muted":
          a[field] = z.boolean().parse(value);
          break;
      }
      a.version++;
      db.run("REPLACE INTO clocks VALUES(?,?,?)", target, field, a.version);
      db.put("articles", a);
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
    days: z.union([z.literal(7), z.literal(21), z.literal(60)]),
    enabled: z.boolean(),
    searches: z.array(z.string().max(300)).max(200),
    email: route,
    webhook: route,
    providers: z.array(z.string()).optional(),
  })
  .partial();
export const schedulePatch = z.strictObject(schedule).partial();
export function configure(db: Store, body: unknown) {
  const patch = settingsPatch.parse(body);
  return db.atomic(() => {
    const old = db.settings;
    db.settings = { ...old, ...patch, providers: old.providers };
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
