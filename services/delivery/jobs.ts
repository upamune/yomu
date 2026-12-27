import { Temporal } from "@js-temporal/polyfill";
import { spawn } from "node:child_process";
import type {
  Article,
  Source,
  Settings,
  Issue,
  Route,
} from "../../packages/contracts/api.ts";
import { digest, need, Store, normalize } from "../host/store.ts";
import { rules } from "../host/engine.ts";
import { escapeXML } from "../host/parse.ts";

type Channel = "email" | "webhook";
export type Series = {
  times: string[];
  weekdays: number[];
  zone: string;
  kind: "new" | "saved";
  title: string;
  query: string;
  folder?: string;
};
export function latest(
  now: number,
  s: Pick<Series, "times" | "weekdays" | "zone">,
) {
  const today = Temporal.Instant.fromEpochMilliseconds(now)
    .toZonedDateTimeISO(s.zone)
    .toPlainDate();
  for (let i = 0; i <= 7; i++) {
    const date = today.subtract({ days: i });
    if (!s.weekdays.includes(date.dayOfWeek % 7)) continue;
    const slots = s.times
      .map((t) => {
        let local = date.toPlainDateTime(t);
        // Skip a gap one minute at a time. Ambiguous wall times use the first instant.
        for (let m = 0; m < 1500; m++) {
          const zoned = local.toZonedDateTime(s.zone);
          if (zoned.toPlainDateTime().equals(local))
            return zoned.epochMilliseconds;
          local = local.add({ minutes: 1 });
        }
        throw Error("invalid time");
      })
      .filter((t) => t <= now);
    if (slots.length) return Math.max(...slots);
  }
  return 0;
}
function permitted(a: Article, s?: Source) {
  return (
    !!s &&
    !s.blocked &&
    !s.muted &&
    !a.muted &&
    s.status !== "停止" &&
    s.status !== "要確認" &&
    !!a.url &&
    !/[?#]/.test(a.url) &&
    !s.url.includes("…")
  );
}
function destination(c: Channel) {
  return digest(
    (c === "email"
      ? process.env.YOMU_OWNER_EMAIL
      : process.env.YOMU_WEBHOOK_URL) || "unconfigured",
  );
}
function status(db: Store, id: string, state: string) {
  const delivery = need(db.get("deliveries", id));
  db.put("deliveries", { ...delivery, status: state });
  db.run("UPDATE outbox SET status=? WHERE id=?", state, id);
}
export function queue(
  db: Store,
  mode: Route["mode"],
  key: string,
  title: string,
  articles: Article[],
  settings: Settings,
  knownSources?: Map<string, Source>,
) {
  let sources = knownSources;
  for (const channel of ["email", "webhook"] as const) {
    const route = settings[channel];
    if (!route.enabled || route.mode !== mode) continue;
    sources ??= db.many(
      "sources",
      articles.map((a) => a.sourceId),
    );
    const items = articles.filter(
      (a) =>
        permitted(a, sources?.get(a.sourceId)) &&
        (route.filter === "all" ||
          a.level === "star" ||
          (route.filter === "picks" && a.level === "highlight")),
    );
    for (let start = 0; start < items.length; start += 100) {
      const event = mode + "." + key + "." + start;
      const id = digest(event + ":" + channel + ":" + destination(channel));
      const payload = {
        id,
        type: mode === "instant" ? "article.selected" : "edition.ready",
        title: title.slice(0, 300),
        articles: items.slice(start, start + 100).map((a) => ({
          id: a.id,
          title: a.title,
          source: a.source.slice(0, 200),
          url: a.url,
          starred: a.level === "star",
          highlighted: a.level === "highlight",
        })),
      };
      if (
        db.run(
          "INSERT OR IGNORE INTO outbox(id,channel,destination,event,status,payload,due) VALUES(?,?,?,?,'queued',?,?)",
          id,
          channel,
          destination(channel),
          event,
          JSON.stringify(payload),
          db.now(),
        ).changes
      )
        db.put("deliveries", {
          id,
          channel,
          status: "queued",
          title,
          at: db.now(),
        });
    }
  }
}
type Batch = {
  title: string;
  items: Issue["items"];
  levels: Article["level"][];
  settings: Settings;
};
export type Claim = {
  series: string;
  slot: number;
  generation: number;
  lo: number;
  hi: number;
  batch: Batch;
};
export function claim(
  db: Store,
  series = "main",
  fixed?: number,
): Claim | undefined {
  return db.atomic(() => {
    const now = db.now();
    const existing = db.one(
      "SELECT * FROM slots WHERE series=? AND state='pending'",
      series,
    );
    if (existing) {
      if (existing.lease > now) return;
      db.run(
        "UPDATE slots SET generation=generation+1,lease=? WHERE series=? AND slot=?",
        now + 90000,
        series,
        existing.slot,
      );
      return {
        ...existing,
        generation: existing.generation + 1,
        batch: JSON.parse(existing.batch),
      } as Claim;
    }
    const row = need(db.one("SELECT * FROM series WHERE id=?", series));
    const settings = db.settings;
    const config: Series = row.config
      ? JSON.parse(row.config)
      : { ...settings, title: "定時便", kind: "new", query: "" };
    const slot = fixed ?? latest(now, config);
    if (slot <= row.last) return;
    const lo = row.cursor,
      hi = db.one("SELECT coalesce(max(seq),0) n FROM events").n;
    const events = db.rows(
      "SELECT seq,id FROM events WHERE seq>? AND seq<=? AND kind=? ORDER BY seq",
      lo,
      hi,
      config.kind,
    );
    const selected = rules(
      events.map((e) => ({
        op: "window",
        low: lo,
        high: hi,
        key: e.seq,
        left: "all",
      })),
    );
    const unique = new Set<string>();
    const batch: Batch = {
      title: config.title,
      items: [],
      levels: [],
      settings,
    };
    const candidates = db.many(
      "articles",
      events.map((e) => e.id),
    );
    const sources = db.many(
      "sources",
      Array.from(candidates.values(), (a) => a.sourceId),
    );
    events.forEach(({ id }, i) => {
      if (selected[i] !== "include" || unique.has(id)) return;
      const a = need(candidates.get(id));
      const s = sources.get(a.sourceId);
      if (
        a.muted ||
        !s ||
        s.muted ||
        s.status === "停止" ||
        (config.folder &&
          s.folder !== config.folder &&
          !s.extraFolders?.includes(config.folder)) ||
        (config.kind === "new" && a.duplicateOf) ||
        (config.kind === "saved" && !a.saved)
      )
        return;
      if (
        config.query &&
        !normalize([a.title, ...a.tags, ...a.paragraphs].join(" ")).includes(
          normalize(config.query),
        )
      )
        return;
      unique.add(id);
      batch.items.push({ articleId: id, revision: a.revision, title: a.title });
      batch.levels.push(a.level);
    });
    db.run(
      "INSERT INTO slots VALUES(?,?,?,?,1,?,?,'pending')",
      series,
      slot,
      lo,
      hi,
      now + 90000,
      JSON.stringify(batch),
    );
    return { series, slot, generation: 1, lo, hi, batch };
  });
}
export function finish(db: Store, job: Claim, summary = "") {
  return db.atomic(() => {
    const { series, slot, generation, lo, hi } = job;
    const current = db.one(
      "SELECT batch FROM slots WHERE series=? AND slot=? AND generation=? AND lease>? AND state='pending'",
      series,
      slot,
      generation,
      db.now(),
    );
    if (!current) return false;
    if (
      !db.run(
        "UPDATE series SET cursor=?,last=? WHERE id=? AND cursor=? AND last<?",
        hi,
        slot,
        series,
        lo,
        slot,
      ).changes
    )
      return false;
    const { title, items, settings, levels }: Batch = JSON.parse(current.batch);
    db.run(
      "UPDATE slots SET state=? WHERE series=? AND slot=?",
      items.length ? "issued" : "empty",
      series,
      slot,
    );
    if (items.length) {
      const id = digest(series + "/" + slot);
      const read = db.articles(items);
      const articles = items.map(({ articleId, revision }, i) => ({
        ...read(articleId, revision),
        level: levels[i],
      }));
      db.run(
        `INSERT INTO issue_items(issue,article,revision)
        SELECT ?, json_extract(value,'$.articleId'),json_extract(value,'$.revision') FROM json_each(?)`,
        id,
        JSON.stringify(items),
      );
      db.put("issues", { id, title, at: slot, items, summary });
      queue(db, "edition", id, title, articles, settings);
    }
    return true;
  });
}
export function recover(db: Store, restore = false) {
  db.atomic(() => {
    for (const row of db.rows(
      "SELECT id FROM outbox WHERE status='sending' OR (? AND status='queued')",
      +restore,
    ))
      status(db, row.id, "held");
    if (restore) {
      const s = db.settings;
      db.settings = {
        ...s,
        email: { ...s.email, enabled: false },
        webhook: { ...s.webhook, enabled: false },
      };
      db.db.exec(
        "DELETE FROM devices;DELETE FROM pairing;DELETE FROM ai_jobs;",
      );
    }
  });
}
export function retry(db: Store, id: string) {
  db.atomic(() => {
    need(
      db.one(
        "SELECT 1 FROM outbox WHERE id=? AND status IN ('held','failed')",
        id,
      ),
      "再送できません",
    );
    status(db, id, "queued");
    db.run("UPDATE outbox SET due=? WHERE id=?", db.now(), id);
  });
}
type Result = "accepted" | "temporary" | "held" | "failed";
export function deliver(channel: Channel, payload: string) {
  return new Promise<Result>((resolve) => {
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH };
    for (const [k, v] of Object.entries(process.env))
      if (
        k.startsWith(channel === "email" ? "YOMU_SMTP_" : "YOMU_WEBHOOK_") ||
        (channel === "email" && k === "YOMU_OWNER_EMAIL")
      )
        env[k] = v;
    const proc = spawn("python3", ["-B", "delivery/worker.py", channel], {
      env,
      timeout: 45000,
      stdio: ["pipe", "ignore", "ignore"],
    });
    proc.on("error", () => resolve("failed"));
    proc.stdin.on("error", () => {});
    proc.stdin.end(payload);
    proc.on("close", (code) =>
      resolve(
        code === 0
          ? "accepted"
          : code === 3
            ? "temporary"
            : code === 2
              ? "failed"
              : "held",
      ),
    );
  });
}
export async function drain(db: Store, send = deliver) {
  const started = db.atomic(() => {
    const settings = db.settings;
    if (!settings.email.enabled && !settings.webhook.enabled) return;
    for (const row of db.rows(
      `SELECT * FROM outbox WHERE status='queued' AND due<=?
        AND ((channel='email' AND ?) OR (channel='webhook' AND ?))
        ORDER BY due LIMIT 16`,
      db.now(),
      +settings.email.enabled,
      +settings.webhook.enabled,
    )) {
      const channel = row.channel as Channel;
      const ids: string[] = JSON.parse(row.payload).articles.map(
        (a: { id: string }) => a.id,
      );
      const articles = db.many("articles", ids);
      const sources = db.many(
        "sources",
        Array.from(articles.values(), (a) => a.sourceId),
      );
      if (
        destination(channel) !== row.destination ||
        !ids.every((id) => {
          const a = articles.get(id);
          return a && permitted(a, sources.get(a.sourceId));
        })
      ) {
        status(db, row.id, "held");
        continue;
      }
      status(db, row.id, "sending");
      db.run("UPDATE outbox SET attempts=attempts+1 WHERE id=?", row.id);
      return {
        id: row.id,
        attempts: row.attempts,
        channel,
        payload: row.payload,
      };
    }
  });
  if (!started) return false;
  const result = await send(started.channel, started.payload).catch(
    () => "held",
  );
  db.atomic(() => {
    const retry = result === "temporary" && started.attempts < 5;
    status(
      db,
      started.id,
      retry ? "queued" : result === "temporary" ? "failed" : result,
    );
    if (retry)
      db.run(
        "UPDATE outbox SET due=? WHERE id=?",
        db.now() + 60000 * 2 ** started.attempts,
        started.id,
      );
  });
  return true;
}
export function rss(db: Store, hash: string) {
  const row = need(
    db.one(
      "SELECT feeds.* FROM feeds JOIN devices ON devices.id=feeds.device WHERE feeds.hash=? AND devices.expires>?",
      hash,
      db.now(),
    ),
    "配信は無効です",
    404,
  );
  const entries = row.issues
    ? issueEntries(db)
    : db
        .find(row.query, undefined, { include: permitted, limit: 200 })
        .map((a) => ({
          id: a.id,
          title: a.title,
          at: a.published,
          url: a.url,
          body: a.paragraphs.join("\n"),
        }));
  return (
    '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>yomu</title><description>yomu</description><link>https://localhost/</link>' +
    entries
      .map(
        (e) =>
          '<item><guid isPermaLink="false">' +
          e.id +
          "</guid><title>" +
          escapeXML(e.title) +
          "</title><pubDate>" +
          new Date(e.at).toUTCString() +
          "</pubDate><link>" +
          escapeXML(e.url) +
          "</link><description>" +
          escapeXML(e.body) +
          "</description></item>",
      )
      .join("") +
    "</channel></rss>"
  );
}

// Page through older issues only when permissions removed whole recent
// issues. Preserve the pinned URL and suppress summaries for partial issues.
function issueEntries(db: Store) {
  const entries: {
    id: string;
    title: string;
    at: number;
    url: string;
    body: string;
  }[] = [];
  let before = Number.MAX_SAFE_INTEGER;
  while (entries.length < 100) {
    const rows = db.rows(
      "SELECT seq,body FROM library WHERE kind='issues' AND body IS NOT NULL AND seq<? ORDER BY seq DESC LIMIT 100",
      before,
    );
    if (!rows.length) break;
    const issues = rows.map((r) => JSON.parse(r.body) as Issue);
    const refs = issues.flatMap((x) => x.items);
    const read = db.articles(refs);
    const sources = db.many(
      "sources",
      refs.map((i) => read(i.articleId).sourceId),
    );
    for (const x of issues) {
      const links: string[] = [];
      for (const i of x.items) {
        const article = read(i.articleId, i.revision);
        if (permitted(article, sources.get(article.sourceId)))
          links.push(i.title + " " + article.url);
      }
      if (!links.length) continue;
      const summary = links.length === x.items.length ? x.summary : "";
      entries.push({
        id: x.id,
        title: x.title,
        at: x.at,
        url: "",
        body: [summary, ...links].join("\n"),
      });
      if (entries.length === 100) break;
    }
    if (rows.length < 100) break;
    before = rows.at(-1)!.seq;
  }
  return entries;
}
