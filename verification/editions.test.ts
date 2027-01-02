import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { backup } from "node:sqlite";
import { Store } from "../services/host/store.ts";
import { ingest, apply, rescore } from "../services/host/library.ts";
import {
  claim,
  finish,
  drain,
  retry,
  recover,
  latest,
  rss,
  type Claim,
} from "../services/delivery/jobs.ts";
import { migrateBriefing } from "../services/host/migrate-briefing.ts";
import { buildBriefing } from "../services/ai/briefing.ts";
import type { Issue } from "../packages/contracts/api.ts";
import { rules } from "../services/host/engine.ts";
import * as fc from "fast-check";
const source = {
  id: "feed",
  title: "海",
  folder: "旅",
  blocked: false,
  render: false,
  muted: false,
  url: "https://example.org",
  status: "正常",
};
const email = { enabled: true, mode: "edition", filter: "all" } as const;
const entries = (start: number, n = 2) =>
  Array.from({ length: n }, (_, i) => ({
    guid: String(start + i),
    title: "記事" + (start + i),
    url: "https://example.org/" + (start + i),
    tags: ["旅"],
    paragraphs: ["情報"],
    published: 1,
  }));
function setup() {
  const db = new Store();
  let now = Date.parse("2026-11-01T03:00Z");
  db.now = () => now;
  db.run("UPDATE series SET last=0");
  db.settings = { ...db.settings, email };
  db.put("sources", source);
  return {
    db,
    tick: (ms: number) => {
      now += ms;
    },
    add: (n: number, count = 2) =>
      ingest(db, source, { title: "海", items: entries(n, count) }),
  };
}
function configureBriefing(db: Store) {
  db.settings = {
    ...db.settings,
    ai: {
      revision: 1,
      profiles: [
        {
          id: "edition",
          name: "朝",
          provider: "ollama",
          model: "editions-test-model",
          reasoning: "low",
        },
      ],
      assignments: { edition: "edition" },
    },
  };
}
function briefingFor(
  job: Claim,
): Pick<Issue, "topics" | "summary" | "generated"> {
  if (!job.batch.items.length)
    return {
      topics: [],
      summary: "まとめられる記事がありません。",
      generated: false,
    };
  return {
    topics: job.batch.items.slice(0, 5).map((item, i) => ({
      kind: i === 0 ? ("lead" as const) : ("interest" as const),
      title: item.title.slice(0, 120) || "無題",
      summary: "要約" + (i + 1),
      articleIds: [item.articleId],
    })),
    summary: "朝の概要",
    generated: false,
  };
}
test("generation fence, fixed batch, rollback injection, empty interval and replay", () => {
  const { db, tick, add } = setup();
  add(1);
  const old = claim(db, 1)!;
  tick(90001);
  assert.equal(finish(db, old, briefingFor(old)), false);
  add(3);
  const next = claim(db, 2)!;
  assert.equal(finish(db, old, briefingFor(old)), false);
  db.db.exec(
    "CREATE TRIGGER inject BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'disconnect'); END;",
  );
  assert.throws(() => finish(db, next, briefingFor(next)), /disconnect/);
  assert.equal(db.one("SELECT cursor FROM series")?.cursor, 0);
  assert.equal(db.all("issues").length, 0);
  db.db.exec("DROP TRIGGER inject");
  assert.equal(finish(db, next, briefingFor(next)), true);
  assert.equal(finish(db, next, briefingFor(next)), false);
  assert.equal(db.all("issues")[0].items.length, 2);
  assert.equal(db.one("SELECT cursor FROM series")?.cursor, 2);
  for (const slot of [2, 3]) {
    const job = claim(db, slot)!;
    finish(db, job, briefingFor(job));
  }
  assert.equal(db.all("issues").length, 2);
  assert.equal(db.all("deliveries").length, 2);
  assert.equal(db.one("SELECT cursor FROM series")?.cursor, 4);
  assert.equal(db.one("SELECT state FROM slots WHERE slot=3")?.state, "empty");
});
test("DST gap and overlap use the first valid minute once, catch up only latest", () => {
  const opts = { zone: "America/New_York", times: ["02:30"], weekdays: [0] };
  assert.equal(
    latest(Date.parse("2026-03-08T08:00Z"), opts),
    Date.parse("2026-03-08T07:00Z"),
  );
  assert.equal(
    latest(Date.parse("2026-11-01T08:00Z"), { ...opts, times: ["01:30"] }),
    Date.parse("2026-11-01T05:30Z"),
  );
  const { db } = setup();
  const job = claim(db)!;
  assert.equal(job.slot, Date.parse("2026-10-31T22:30Z"));
  finish(db, job, briefingFor(job));
  assert.equal(claim(db), undefined);
});
test("independent pause, uncertain outcome held, manual resend stable, changed permissions", async () => {
  const { db, add, tick } = setup();
  db.settings = { ...db.settings, webhook: email };
  add(1);
  const first = claim(db, 1)!;
  finish(db, first, briefingFor(first));
  db.settings = { ...db.settings, email: { ...email, enabled: false } };
  let payload = "";
  await drain(db, async (ch, text) => {
    assert.equal(ch, "webhook");
    payload = text;
    throw Error("lost ack");
  });
  tick(99999999);
  assert.equal(
    await drain(db, async () => {
      throw Error();
    }),
    false,
  );
  const held = db.all("deliveries").find((e) => e.channel === "webhook")!;
  assert.equal(held.status, "held");
  retry(db, held.id);
  await drain(db, async (_, body) => {
    assert.equal(body, payload);
    return "accepted";
  });
  db.settings = { ...db.settings, email };
  db.put("sources", { ...source, blocked: true });
  assert.equal(
    await drain(db, async () => {
      throw Error();
    }),
    false,
  );
  assert.equal(
    db.all("deliveries").find((e) => e.channel === "email")!.status,
    "held",
  );
});
test("preference inversion, decay, manual persistence, no retroactive notifications", () => {
  const { db, add, tick } = setup();
  db.settings = {
    ...db.settings,
    webhook: { enabled: true, mode: "instant", filter: "stars" },
  };
  add(1, 5);
  const a = db.all("articles");
  function edit(i: number, value: "star" | "more" | "less" | "clear") {
    apply(db, "d", [
      {
        id: i + value,
        target: a[i].id,
        base: db.article(a[i].id).version,
        ...(value === "star"
          ? { field: "manual", value }
          : { field: "feedback", value }),
      },
    ]);
  }
  edit(0, "more");
  edit(1, "more");
  assert.equal(db.article(a[0].id).feedback, "more");
  assert.equal(db.article(a[4].id).feedback, undefined);
  assert.equal(db.article(a[4].id).level, "star");
  edit(3, "star");
  tick(21 * 86400000);
  edit(0, "less");
  edit(1, "less");
  assert.equal(db.article(a[1].id).feedback, "less");
  assert.equal(db.article(a[4].id).level, "off");
  edit(0, "clear");
  assert.equal(db.article(a[0].id).feedback, undefined);
  tick(181 * 86400000);
  rescore(db);
  assert.equal(db.article(a[3].id).level, "star");
  assert.equal(db.article(a[1].id).feedback, undefined);
  assert.equal(db.article(a[4].id).score, 30);
  assert.equal(db.all("deliveries").length, 0);
});
test("online backup to independent volume, no restored device or automatic retry", async () => {
  const { db, add } = setup();
  add(1);
  const job = claim(db, 1)!;
  finish(db, job, briefingFor(job));
  const dir = mkdtempSync(join(tmpdir(), "yomu-"));
  try {
    const path = join(dir, "recovery.sqlite");
    await backup(db.db, path);
    const restored = new Store(path);
    recover(restored, true);
    assert.equal(restored.one("PRAGMA integrity_check")?.integrity_check, "ok");
    assert.equal(restored.all("issues").length, 1);
    assert.equal(restored.all("deliveries")[0].status, "held");
    assert.equal(await drain(restored), false);
    restored.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("same local calendar day issues at most once even after time changes", () => {
  const { db, add, tick } = setup();
  add(1);
  const first = claim(db)!;
  assert.equal(first.slot, Date.parse("2026-10-31T22:30Z"));
  finish(db, first, briefingFor(first));
  db.settings = { ...db.settings, times: ["09:00"] };
  assert.equal(claim(db), undefined);
  db.settings = { ...db.settings, times: ["07:00"] };
  assert.equal(claim(db), undefined);
  tick(Date.parse("2026-11-02T00:00Z") - db.now());
  add(2);
  const next = claim(db)!;
  assert.equal(next.slot, Date.parse("2026-11-01T22:00Z"));
  finish(db, next, briefingFor(next));
  assert.equal(claim(db), undefined);
});
test("invalid briefing is rejected without losing the pending lease or creating an issue", () => {
  const { db, add, tick } = setup();
  add(1);
  const job = claim(db, 1)!;
  assert.throws(() =>
    finish(db, job, {
      topics: [
        {
          kind: "lead",
          title: "題",
          summary: "まとめ",
          articleIds: [job.batch.items[0].articleId],
        },
      ],
      summary: "",
      generated: false,
    }),
  );
  assert.equal(db.all("issues").length, 0);
  assert.equal(
    db.one("SELECT state FROM slots WHERE slot=1")?.state,
    "pending",
  );
  const invalid = [
    { topics: [], summary: "概要", generated: false },
    {
      topics: [
        { kind: "lead", title: "題", summary: "要約", articleIds: ["missing"] },
      ],
      summary: "概要",
      generated: false,
    },
    {
      topics: [
        {
          kind: "lead",
          title: "題",
          summary: "要約",
          articleIds: [job.batch.items[0].articleId],
        },
        {
          kind: "interest",
          title: "題2",
          summary: "要約",
          articleIds: [job.batch.items[0].articleId],
        },
        {
          kind: "interest",
          title: "題3",
          summary: "要約",
          articleIds: [job.batch.items[0].articleId],
        },
        {
          kind: "interest",
          title: "題4",
          summary: "要約",
          articleIds: [job.batch.items[0].articleId],
        },
        {
          kind: "interest",
          title: "題5",
          summary: "要約",
          articleIds: [job.batch.items[0].articleId],
        },
        {
          kind: "interest",
          title: "題6",
          summary: "要約",
          articleIds: [job.batch.items[0].articleId],
        },
      ],
      summary: "概要",
      generated: false,
    },
  ];
  for (const briefing of invalid)
    assert.throws(() => finish(db, job, briefing as any));
  assert.equal(finish(db, job, briefingFor(job)), true);
  const empty = claim(db, 2)!;
  assert.equal(empty.batch.items.length, 0);
  assert.throws(() =>
    finish(db, empty, {
      topics: [
        { kind: "lead", title: "題", summary: "要約", articleIds: ["x"] },
      ],
      summary: "概要",
      generated: false,
    }),
  );
  assert.equal(
    finish(db, empty, {
      topics: [],
      summary: "まとめられる記事がありません。",
      generated: false,
    }),
    true,
  );
  assert.equal(db.all("issues").length, 1);
});
test("real briefing retracts a source, consumes the empty slot and issues the following morning", async () => {
  const previous = process.env.YOMU_LOCAL_OLLAMA_MODEL;
  process.env.YOMU_LOCAL_OLLAMA_MODEL = "editions-test-local";
  try {
    const { db, add, tick } = setup();
    configureBriefing(db);
    add(1, 2);
    const first = claim(db)!;
    assert.equal(first.slot, Date.parse("2026-10-31T22:30Z"));
    const retracted = await buildBriefing(db, first.batch.items, async () => {
      db.put("sources", { ...source, blocked: true });
      return JSON.stringify({
        summary: "朝の概要",
        topics: [{ kind: "lead", title: "題", summary: "要約", articles: [1] }],
      });
    });
    assert.equal(retracted.generated, false);
    assert.deepEqual(retracted.topics, []);
    assert.equal(retracted.summary, "まとめられる記事がありません。");
    assert.equal(finish(db, first, retracted), true);
    assert.equal(db.all("issues").length, 0);
    assert.equal(db.all("deliveries").length, 0);
    assert.equal(
      db.one("SELECT state FROM slots WHERE slot=?", first.slot)?.state,
      "empty",
    );

    const other = { ...source, id: "other", url: "https://example.org/other" };
    db.put("sources", other);
    tick(Date.parse("2026-11-01T22:30Z") - db.now());
    ingest(db, other, { title: "海", items: entries(10, 2) });
    const next = claim(db)!;
    assert.equal(next.slot, Date.parse("2026-11-01T22:30Z"));
    assert.equal(next.batch.items.length, 2);
    const following = await buildBriefing(db, next.batch.items, async () =>
      JSON.stringify({
        summary: "次の朝の概要",
        topics: [
          { kind: "lead", title: "次の題", summary: "次の要約", articles: [1] },
        ],
      }),
    );
    assert.equal(following.generated, true);
    assert.equal(finish(db, next, following), true);
    assert.equal(db.all("issues").length, 1);
    assert.equal(db.all("issues")[0].summary, "次の朝の概要");
    assert.deepEqual(
      db
        .all("issues")[0]
        .items.map((item) => item.articleId)
        .sort(),
      next.batch.items.map((item) => item.articleId).sort(),
    );
    assert.ok(
      db
        .all("issues")[0]
        .topics.every((topic) =>
          topic.articleIds.every((id) =>
            db.all("issues")[0].items.some((item) => item.articleId === id),
          ),
        ),
    );
  } finally {
    if (previous === undefined) delete process.env.YOMU_LOCAL_OLLAMA_MODEL;
    else process.env.YOMU_LOCAL_OLLAMA_MODEL = previous;
  }
});
test("finish blocks publication when a referenced source becomes private after generation", async () => {
  const previous = process.env.YOMU_LOCAL_OLLAMA_MODEL;
  process.env.YOMU_LOCAL_OLLAMA_MODEL = "editions-test-local";
  try {
    const { db, add } = setup();
    configureBriefing(db);
    add(1, 2);
    const job = claim(db)!;
    const briefing = await buildBriefing(db, job.batch.items, async () =>
      JSON.stringify({
        summary: "朝の概要",
        topics: [{ kind: "lead", title: "題", summary: "要約", articles: [1] }],
      }),
    );
    assert.equal(briefing.generated, true);
    assert.equal(briefing.topics.length, 1);
    db.put("sources", { ...source, blocked: true });
    assert.equal(finish(db, job, briefing), true);
    assert.equal(db.all("issues").length, 0);
    assert.equal(db.all("deliveries").length, 0);
    assert.equal(db.one("SELECT count(*) n FROM issue_items")?.n, 0);
    assert.equal(
      db.one("SELECT state FROM slots WHERE slot=?", job.slot)?.state,
      "empty",
    );
  } finally {
    if (previous === undefined) delete process.env.YOMU_LOCAL_OLLAMA_MODEL;
    else process.env.YOMU_LOCAL_OLLAMA_MODEL = previous;
  }
});
test("internal candidates accept query and fragment URLs while external delivery stays strict", () => {
  const { db } = setup();
  const ids = ["feed", "blocked", "muted", "review", "stopped"];
  for (const id of ids)
    db.put("sources", { ...source, id, url: "https://example.org/" + id });
  const item = (guid: string, title: string, url: string) => ({
    guid,
    title,
    url,
    tags: ["旅"],
    paragraphs: ["情報"],
    published: 1,
  });
  ingest(
    db,
    { ...source, id: "feed" },
    {
      title: "海",
      items: [
        item("ok", "通常", "https://example.org/ok"),
        item("q", "クエリ", "https://example.org/q?x=1"),
        item("h", "断片", "https://example.org/h#top"),
        item(
          "muted-article",
          "記事ミュート",
          "https://example.org/muted-article",
        ),
        item("read", "既読", "https://example.org/read"),
        item("dup", "重複", "https://example.org/dup"),
      ],
    },
  );
  for (const [id, title] of [
    ["blocked", "停止源"],
    ["muted", "ミュート源"],
    ["review", "確認源"],
    ["stopped", "停止記事源"],
  ])
    ingest(
      db,
      { ...source, id },
      {
        title: "海",
        items: [item(id, title, "https://example.org/" + id)],
      },
    );
  const find = (title: string) =>
    db.all("articles").find((a) => a.title === title)!;
  db.put("articles", { ...find("記事ミュート"), muted: true });
  db.put("articles", { ...find("既読"), read: true });
  db.put("articles", { ...find("重複"), duplicateOf: "other" });
  db.put("sources", {
    ...source,
    id: "blocked",
    blocked: true,
    url: "https://example.org/blocked",
  });
  db.put("sources", {
    ...source,
    id: "muted",
    muted: true,
    url: "https://example.org/muted",
  });
  db.put("sources", {
    ...source,
    id: "review",
    status: "要確認",
    url: "https://example.org/review",
  });
  db.put("sources", {
    ...source,
    id: "stopped",
    status: "停止",
    url: "https://example.org/stopped",
  });
  const job = claim(db, 1)!;
  assert.deepEqual(
    job.batch.items.map((x) => x.title).sort(),
    ["クエリ", "通常", "断片"].sort(),
  );
  finish(db, job, briefingFor(job));
  const issue = db.all("issues")[0];
  assert.deepEqual(
    issue.items.map((x) => x.title).sort(),
    ["クエリ", "通常", "断片"].sort(),
  );
  const outbox = db.rows("SELECT payload FROM outbox WHERE channel='email'");
  assert.equal(outbox.length, 1);
  assert.deepEqual(
    JSON.parse(outbox[0].payload).articles.map((a: any) => a.title),
    ["通常"],
  );
  assert.ok(
    issue.topics.every((t) =>
      t.articleIds.every((id) => issue.items.some((i) => i.articleId === id)),
    ),
  );
});
test("issues pin source links without implicit read state and private rss uses source links only", () => {
  const { db, add } = setup();
  add(1, 2);
  const job = claim(db, 1)!;
  finish(db, job, briefingFor(job));
  const issue = db.all("issues")[0];
  assert.equal(issue.title, "朝のブリーフィング");
  assert.equal(issue.summary, "朝の概要");
  assert.equal(issue.generated, false);
  assert.ok(issue.topics.length >= 1 && issue.topics.length <= 5);
  assert.ok(
    issue.topics
      .flatMap((t) => t.articleIds)
      .every((id) => issue.items.some((item) => item.articleId === id)),
  );
  const articles = db.all("articles");
  assert.ok(articles.every((a) => !a.read));
  db.run(
    "INSERT INTO devices VALUES('d','hash','dev','device','[]',NULL,?,0)",
    db.now() + 1e6,
  );
  db.run("INSERT INTO feeds VALUES('rss','d','',1)");
  const xml = rss(db, "rss");
  for (const a of articles) assert.ok(xml.includes(a.url));
  assert.ok(!xml.includes("朝の概要"));
  assert.ok(!xml.includes("要約1"));
  apply(db, "device", [
    {
      id: "open",
      target: articles[0].id,
      base: articles[0].version,
      field: "read",
      value: true,
    } as const,
  ]);
  assert.equal(db.article(articles[0].id).read, true);
  assert.equal(db.article(articles[1].id).read, false);
});
test("legacy briefing migration is one-shot, replicates held deliveries and preserves unrelated data", () => {
  const db = new Store();
  const now = Date.parse("2026-11-01T03:00Z");
  db.now = () => now;
  db.run("DELETE FROM config WHERE key='briefing'");
  db.put("sources", source);
  ingest(db, source, { title: "海", items: entries(1, 2) });
  const articles = db.all("articles");
  db.run("INSERT INTO config VALUES('unrelated','keep')");
  db.settings = {
    ...db.settings,
    times: ["08:15", "12:00", "18:30"],
    weekdays: [1, 3, 5],
    zone: "America/New_York",
    email: { enabled: true, mode: "edition", filter: "all" },
    webhook: { enabled: true, mode: "instant", filter: "stars" },
  };
  db.run("INSERT INTO series VALUES('custom',0,0,NULL)");
  db.run(
    "INSERT INTO slots VALUES('main',100,0,1,1,?, '{}','issued')",
    now + 90000,
  );
  db.run(
    "INSERT INTO slots VALUES('custom',50,0,1,1,?, '{}','pending')",
    now + 90000,
  );
  db.put("issues", {
    id: "old-issue",
    title: "朝のブリーフィング",
    at: now - 1000,
    summary: "旧要約",
    generated: false,
    topics: [
      {
        kind: "lead",
        title: "旧",
        summary: "旧",
        articleIds: [articles[0].id],
      },
    ],
    items: [
      {
        articleId: articles[0].id,
        revision: articles[0].revision,
        title: articles[0].title,
      },
    ],
  });
  db.run(
    "INSERT INTO issue_items VALUES('old-issue',?,?)",
    articles[0].id,
    articles[0].revision,
  );
  db.run("INSERT INTO issue_items VALUES('gone-issue','x',1)");
  db.run(
    "INSERT INTO devices VALUES('dev','hash','dev','device','[]',NULL,?,0)",
    now + 1e6,
  );
  db.run("INSERT INTO feeds VALUES('f-issues','dev','',1)");
  db.run("INSERT INTO feeds VALUES('f-query','dev','q',0)");
  const delivery = (
    id: string,
    channel: string,
    status: string,
    event: string,
  ) => {
    db.put("deliveries", {
      id,
      channel,
      status,
      title: "朝のブリーフィング",
      at: now,
    });
    db.run(
      "INSERT INTO outbox(id,channel,destination,event,status,payload,attempts,due) VALUES(?,?,?,?,?,'{}',0,?)",
      id,
      channel,
      "dest-" + id,
      event,
      status,
      now,
    );
  };
  delivery("d-ed-queued", "email", "queued", "edition.old.0");
  delivery("d-ed-sending", "webhook", "sending", "edition.old.1");
  delivery("d-ed-held", "email", "held", "edition.old.2");
  delivery("d-instant", "webhook", "queued", "instant.article.x.0");
  const cursor = db.one("SELECT coalesce(max(seq),0) n FROM library").n;
  migrateBriefing(db);
  assert.equal(
    db.one("SELECT value FROM config WHERE key='briefing'")?.value,
    "1",
  );
  assert.equal(
    db.one("SELECT value FROM config WHERE key='unrelated'")?.value,
    "keep",
  );
  assert.deepEqual(db.all("articles"), articles);
  assert.equal(db.all("issues").length, 0);
  assert.equal(db.get("issues", "old-issue"), undefined);
  assert.equal(db.one("SELECT count(*) n FROM issue_items").n, 0);
  assert.equal(db.one("SELECT count(*) n FROM slots").n, 0);
  assert.deepEqual(
    db.rows("SELECT id FROM series").map((r) => r.id),
    ["main"],
  );
  assert.deepEqual(
    db.rows("SELECT hash FROM feeds").map((r) => r.hash),
    ["f-query"],
  );
  assert.deepEqual(
    Object.fromEntries(
      db.rows("SELECT id,status FROM outbox").map((r) => [r.id, r.status]),
    ),
    {
      "d-ed-queued": "held",
      "d-ed-sending": "held",
      "d-ed-held": "held",
      "d-instant": "queued",
    },
  );
  assert.deepEqual(
    Object.fromEntries(db.all("deliveries").map((d) => [d.id, d.status])),
    {
      "d-ed-queued": "held",
      "d-ed-sending": "held",
      "d-ed-held": "held",
      "d-instant": "queued",
    },
  );
  const settings = db.settings;
  assert.deepEqual(settings.times, ["08:15"]);
  assert.deepEqual(settings.weekdays, [1, 3, 5]);
  assert.equal(settings.zone, "America/New_York");
  assert.equal(settings.email.enabled, false);
  assert.equal(settings.email.filter, "all");
  assert.equal(settings.webhook.enabled, true);
  assert.equal(settings.webhook.mode, "instant");
  assert.equal(settings.webhook.filter, "stars");
  const delta = db.changes(cursor);
  assert.ok(
    delta.deleted.some((d) => d.kind === "issues" && d.id === "old-issue"),
  );
  assert.deepEqual(
    Object.fromEntries(delta.deliveries.map((d) => [d.id, d.status])),
    { "d-ed-queued": "held", "d-ed-sending": "held" },
  );
  assert.equal(delta.articles.length, 0);
  const seq = db.one("SELECT coalesce(max(seq),0) n FROM library").n;
  const before = db.settings;
  db.run(
    "INSERT INTO slots VALUES('main',999,0,1,1,?, '{}','issued')",
    now + 90000,
  );
  migrateBriefing(db);
  assert.equal(db.one("SELECT coalesce(max(seq),0) n FROM library").n, seq);
  assert.deepEqual(db.settings, before);
  assert.equal(db.one("SELECT count(*) n FROM slots").n, 1);
  assert.deepEqual(db.all("articles"), articles);
  assert.equal(db.all("issues").length, 0);
  assert.equal(
    db.one("SELECT status FROM outbox WHERE id='d-instant'")?.status,
    "queued",
  );
});
test("PBT: deduplicate and preserve latest explicit unread across revisions", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 10 }),
      fc.string({ minLength: 1, maxLength: 80 }),
      (n, text) => {
        const { db, add } = setup();
        try {
          add(1, n);
          assert.equal(add(1, n), 0);
          const a = db.all("articles")[0];
          const op = {
            id: "op",
            field: "read",
            value: true,
            base: a.version,
            target: a.id,
          } as const;
          apply(db, "d", [op]);
          apply(db, "d", [op]);
          const items = entries(1, n).map((x) => ({
            ...x,
            paragraphs: [text],
          }));
          ingest(db, source, { title: "海", items });
          assert.equal(db.all("articles").length, n);
          assert.ok(db.article(a.id).read);
        } finally {
          db.db.close();
        }
      },
    ),
    { seed: 20261227, numRuns: Number(process.env.PBT_RUNS || 50) },
  );
});
test(
  "Lean 808 input oracle against Blood resolve",
  { skip: !existsSync(".local/marks.json") },
  () => {
    const vectors: [number, boolean, string, string][] = JSON.parse(
      readFileSync(".local/marks.json", "utf8"),
    ).map((row: unknown[]) => row.flat(2));
    assert.equal(vectors.length, 808);
    assert.deepEqual(
      rules(
        vectors.map(([score, enabled, manual]) => ({
          op: "resolve",
          key: score,
          left: manual,
          right: String(enabled),
        })),
      ),
      vectors.map((x) => x[3]),
    );
  },
);
test(
  "Quint ITF lease transitions against Blood and SQLite",
  { skip: !existsSync(".local/editions.itf.json") },
  () => {
    const states = JSON.parse(
      readFileSync(".local/editions.itf.json", "utf8"),
      (_, v) =>
        v?.["#bigint"] !== undefined
          ? Number(v["#bigint"])
          : v?.["#map"]
            ? Object.fromEntries(v["#map"])
            : (v?.["#tup"] ?? v),
    ).states;
    const { db, tick, add } = setup();
    const jobs: Record<number, Claim> = {};
    let added = 0;
    for (let i = 1; i < states.length; i++) {
      const before = states[i - 1],
        now = states[i];
      if (!before.owner && now.owner) {
        if (added === now.db.cursor) {
          add(added + 1);
          added += 2;
        }
        jobs[now.owner] = claim(db, now.pending[now.owner])!;
      } else if (now.db.cursor > before.db.cursor)
        assert.ok(
          finish(db, jobs[before.owner], briefingFor(jobs[before.owner])),
        );
      else if (before.owner && !now.owner) tick(90001);
      for (const w of [1, 2])
        if (
          before.pending[w] &&
          !now.pending[w] &&
          now.db.cursor === before.db.cursor
        )
          assert.equal(finish(db, jobs[w], briefingFor(jobs[w])), false);
      assert.equal(db.one("SELECT cursor FROM series")!.cursor, now.db.cursor);
      const issues = db.all("issues").reverse();
      assert.deepEqual(
        issues.map((x) => x.at),
        now.db.issues,
      );
      assert.deepEqual(
        issues.flatMap((x) =>
          x.items.map((a) => [x.at, Number(a.title.slice(2))]),
        ),
        now.db.items,
      );
      assert.equal(
        db.rows("SELECT * FROM issue_items").length,
        now.db.items.length,
      );
      assert.deepEqual(
        db
          .rows("SELECT event FROM outbox ORDER BY rowid")
          .map(
            (r) => issues.find((x) => r.event === "edition." + x.id + ".0")?.at,
          ),
        now.db.outbox,
      );
    }
    assert.ok(added >= 2);
  },
);
