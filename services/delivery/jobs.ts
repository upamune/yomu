import { Temporal } from "@js-temporal/polyfill";
import { spawn } from "node:child_process";
import {
  BRIEFING_TITLE,
  type Article,
  type Source,
  type Settings,
  type Issue,
  type Route,
} from "../../packages/contracts/api.ts";
import { digest, need, Store } from "../host/store.ts";
import { rules } from "../host/engine.ts";
import { escapeXML } from "../host/parse.ts";

type Channel = "email" | "webhook";
export function latest(
  now: number,
  s: Pick<Settings, "times" | "weekdays" | "zone">,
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
function local(a: Article | undefined, s?: Source): a is Article {
  return (
    !!a &&
    !!s &&
    !!a.url &&
    !s.blocked &&
    !s.muted &&
    !s.url.includes("…") &&
    !a.muted &&
    s.status !== "停止" &&
    s.status !== "要確認"
  );
}
export function eligible(
  article: Article | undefined,
  source: Source | undefined,
  current: Article | undefined = article,
  currentSource: Source | undefined = source,
): boolean {
  if (!local(article, source)) return false;
  if (!local(current, currentSource)) return false;
  return !current.read && !current.duplicateOf;
}
function permitted(a: Article, s?: Source): boolean {
  return local(a, s) && !!s && !/[?#]/.test(a.url) && !s.url.includes("…");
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
const SERIES = "main";
const LEASE = 90000;
export function claim(db: Store, fixed?: number): Claim | undefined {
  return db.atomic(() => {
    const now = db.now();
    const existing = db.one(
      "SELECT * FROM slots WHERE series=? AND state='pending'",
      SERIES,
    );
    if (existing) {
      if (existing.lease > now) return;
      db.run(
        "UPDATE slots SET generation=generation+1,lease=? WHERE series=? AND slot=?",
        now + LEASE,
        SERIES,
        existing.slot,
      );
      return {
        ...existing,
        generation: existing.generation + 1,
        batch: JSON.parse(existing.batch),
      } as Claim;
    }
    const row = need(db.one("SELECT * FROM series WHERE id=?", SERIES));
    const settings = db.settings;
    const slot =
      fixed ??
      latest(now, {
        times: settings.times.slice(0, 1),
        weekdays: settings.weekdays,
        zone: settings.zone,
      });
    if (slot <= row.last) return;
    if (fixed === undefined && row.last > 0) {
      const day = (ms: number) =>
        Temporal.Instant.fromEpochMilliseconds(ms)
          .toZonedDateTimeISO(settings.zone)
          .toPlainDate()
          .toString();
      if (day(slot) === day(row.last)) return;
    }
    const lo = row.cursor,
      hi = db.one("SELECT coalesce(max(seq),0) n FROM events").n;
    const events = db.rows(
      "SELECT seq,id FROM events WHERE seq>? AND seq<=? AND kind='new' ORDER BY seq",
      lo,
      hi,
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
      const a = candidates.get(id);
      if (!a || !eligible(a, sources.get(a.sourceId))) return;
      unique.add(id);
      batch.items.push({ articleId: id, revision: a.revision, title: a.title });
      batch.levels.push(a.level);
    });
    db.run(
      "INSERT INTO slots VALUES(?,?,?,?,1,?,?,'pending')",
      SERIES,
      slot,
      lo,
      hi,
      now + LEASE,
      JSON.stringify(batch),
    );
    return { series: SERIES, slot, generation: 1, lo, hi, batch };
  });
}
export function renew(db: Store, job: Claim) {
  return db.atomic(() => {
    const now = db.now();
    return !!db.run(
      "UPDATE slots SET lease=? WHERE series=? AND slot=? AND generation=? AND state='pending' AND lease>?",
      now + LEASE,
      SERIES,
      job.slot,
      job.generation,
      now,
    ).changes;
  });
}
function validBriefing(
  briefing: Pick<Issue, "topics" | "summary" | "generated"> | undefined,
  items: Issue["items"],
) {
  if (
    !briefing ||
    typeof briefing.summary !== "string" ||
    !briefing.summary.trim() ||
    briefing.summary.length > 600 ||
    typeof briefing.generated !== "boolean" ||
    !Array.isArray(briefing.topics) ||
    briefing.topics.length > 5
  )
    return false;
  if (!briefing.topics.length) return true;
  const ids = new Set(items.map((item) => item.articleId));
  const kinds = new Set(["lead", "interest", "update", "discover"]);
  const used = new Set<string>();
  for (const topic of briefing.topics) {
    if (
      !topic ||
      !kinds.has(topic.kind) ||
      typeof topic.title !== "string" ||
      !topic.title.trim() ||
      topic.title.length > 120 ||
      typeof topic.summary !== "string" ||
      !topic.summary.trim() ||
      topic.summary.length > 600 ||
      !Array.isArray(topic.articleIds) ||
      !topic.articleIds.length
    )
      return false;
    for (const id of topic.articleIds) {
      if (typeof id !== "string" || !ids.has(id) || used.has(id)) return false;
      used.add(id);
    }
  }
  return true;
}
type Eligible = {
  item: Issue["items"][number];
  level: Article["level"];
  article: Article;
};
function eligibleBatch(
  db: Store,
  items: Issue["items"],
  levels: Article["level"][],
) {
  const current = db.many(
    "articles",
    items.map((item) => item.articleId),
  );
  const read = db.articles(items, current);
  const sourceIds = new Set<string>();
  const resolved: {
    item: Issue["items"][number];
    level: Article["level"];
    article: Article;
    now: Article;
  }[] = [];
  items.forEach((item, i) => {
    const now = current.get(item.articleId);
    if (!now) return;
    sourceIds.add(now.sourceId);
    let article: Article;
    try {
      article = read(item.articleId, item.revision);
    } catch {
      return;
    }
    sourceIds.add(article.sourceId);
    resolved.push({ item, level: levels[i], article, now });
  });
  const sources = db.many("sources", sourceIds);
  const eligibleItems: Eligible[] = [];
  for (const { item, level, article, now } of resolved) {
    if (
      !eligible(
        article,
        sources.get(article.sourceId),
        now,
        sources.get(now.sourceId),
      )
    )
      continue;
    eligibleItems.push({ item, level, article });
  }
  return { eligible: eligibleItems, sources };
}
export function finish(
  db: Store,
  job: Claim,
  briefing: Pick<Issue, "topics" | "summary" | "generated">,
) {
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
    const { items, settings, levels }: Batch = JSON.parse(current.batch);
    if (!validBriefing(briefing, items)) throw Error("invalid briefing");
    const { eligible, sources } = eligibleBatch(db, items, levels);
    const allowed = new Set(eligible.map(({ item }) => item.articleId));
    const referenced = briefing.topics.flatMap((topic) => topic.articleIds);
    const blocked = referenced.some((id) => !allowed.has(id));
    if (!briefing.topics.length && eligible.length)
      throw Error("invalid briefing");
    const publish = briefing.topics.length > 0 && !blocked;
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
    db.run(
      "UPDATE slots SET state=? WHERE series=? AND slot=?",
      publish ? "issued" : "empty",
      series,
      slot,
    );
    if (publish) {
      const published = eligible.map(({ item }) => item);
      const id = digest(series + "/" + slot);
      const articles = eligible.map(({ article, level }) => ({
        ...article,
        level,
      }));
      db.run(
        `INSERT INTO issue_items(issue,article,revision)
        SELECT ?, json_extract(value,'$.articleId'),json_extract(value,'$.revision') FROM json_each(?)`,
        id,
        JSON.stringify(published),
      );
      db.put("issues", {
        id,
        title: BRIEFING_TITLE,
        at: slot,
        items: published,
        summary: briefing.summary,
        topics: briefing.topics,
        generated: briefing.generated,
      });
      queue(db, "edition", id, BRIEFING_TITLE, articles, settings, sources);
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
// issues. External feeds only carry source links, never briefing text.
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
      entries.push({
        id: x.id,
        title: x.title,
        at: x.at,
        url: "",
        body: links.join("\n"),
      });
      if (entries.length === 100) break;
    }
    if (rows.length < 100) break;
    before = rows.at(-1)!.seq;
  }
  return entries;
}
