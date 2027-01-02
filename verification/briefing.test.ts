import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../services/host/store.ts";
import { buildBriefing } from "../services/ai/briefing.ts";
import type { Article, Source } from "../packages/contracts/api.ts";

process.env.YOMU_LOCAL_OLLAMA_MODEL = "briefing-test-local";
const NOW = Date.parse("2027-01-03T00:00:00Z");

function source(id = "s", over: Partial<Source> = {}): Source {
  return {
    id,
    title: "海の便り",
    folder: "旅",
    muted: false,
    blocked: false,
    status: "正常",
    render: false,
    url: "https://example.org/" + id,
    ...over,
  };
}

function art(i: number, over: Partial<Article> = {}): Article {
  return {
    id: "a" + i,
    sourceId: "s",
    source: "海の便り",
    title: "記事" + i,
    url: "https://example.org/a" + i,
    published: NOW - i * 3600000,
    paragraphs: ["本文" + i],
    revision: 1,
    tags: [],
    read: false,
    saved: false,
    muted: false,
    level: "highlight",
    manual: "inherit",
    score: 50,
    reason: "",
    version: 1,
    ...over,
  };
}

function setup() {
  const db = new Store();
  db.now = () => NOW;
  db.put("sources", source());
  return db;
}

function configure(db: Store) {
  db.settings = {
    ...db.settings,
    ai: {
      revision: 1,
      profiles: [
        {
          id: "e",
          name: "edition",
          provider: "ollama",
          model: "test-model",
          reasoning: "low",
        },
      ],
      assignments: { edition: "e" },
    },
  };
}

function itemsOf(articles: Article[]) {
  return articles.map((a) => ({
    articleId: a.id,
    revision: a.revision,
    title: a.title,
  }));
}

const answer = (topics: unknown[], summary = "朝の概要") =>
  JSON.stringify({ summary, topics });

test("ranks beyond the first five and sends grounded excerpts to the edition route", async () => {
  const db = setup();
  configure(db);
  const articles: Article[] = [];
  for (let i = 1; i <= 8; i++) {
    const a = art(i, {
      score: 100 - i * 5,
      title: `話題${i}`,
      tags: ["旅"],
      paragraphs: [`第${i}の本文です。`],
    });
    db.put("articles", a);
    articles.push(a);
  }
  // Private fields, tags and history must never reach the prompt.
  articles[7] = {
    ...articles[7],
    memos: [{ id: "m", text: "秘密メモ", kind: "saved", createdAt: NOW }],
    url: "https://private.example.org/secret",
  };
  db.put("articles", articles[7]);
  articles[0] = { ...articles[0], tags: ["旅", "秘密タグ"] };
  db.put("articles", articles[0]);
  const prior = art(99, {
    read: true,
    tags: ["秘密タグ"],
    paragraphs: ["秘密の既読本文"],
    title: "秘密の既読記事",
  });
  db.put("articles", prior);
  db.put("issues", {
    id: "prior-secret",
    title: "朝のブリーフィング",
    at: NOW - 86400000,
    summary: "秘密の履歴",
    generated: false,
    topics: [
      {
        kind: "lead",
        title: "秘密の話題",
        summary: "秘密の履歴",
        articleIds: [prior.id],
      },
    ],
    items: [{ articleId: prior.id, revision: 1, title: prior.title }],
  });

  let seen: any[] = [];
  const result = await buildBriefing(db, itemsOf(articles), async (...args) => {
    seen = args;
    return answer([
      { kind: "lead", title: "重要", summary: "まとめ", articles: [8, 1] },
    ]);
  });

  assert.equal(result.generated, true);
  assert.deepEqual(result.topics[0].articleIds, ["a8", "a1"]);
  assert.equal(result.summary, "朝の概要");
  assert.equal(seen[1], "ollama");
  assert.equal(seen[4], "EDITION");
  assert.deepEqual(seen[5], { edition: true });
  assert.equal(seen[6], "test-model");
  assert.equal(seen[7], "low");

  const prompt = seen[2];
  assert.ok(prompt.system.includes("JSON"));
  const payload = JSON.parse(prompt.user);
  assert.equal(payload.articles.length, 8);
  assert.equal(payload.articles[7].index, 8);
  assert.equal(payload.articles[7].title, "話題8");
  assert.ok(payload.articles[7].excerpt.includes("第8の本文です。"));
  assert.ok(
    seen[3].some(
      (r: any) =>
        r.articleId === "a8" &&
        r.revision === 1 &&
        r.quote === "第8の本文です。",
    ),
  );
  assert.ok(!prompt.user.includes("https://"));
  assert.ok(!prompt.user.includes("秘密メモ"));
  assert.ok(!prompt.user.includes("秘密タグ"));
  assert.ok(!prompt.user.includes("秘密の既読本文"));
  assert.ok(!prompt.user.includes("秘密の履歴"));
  assert.ok(!prompt.user.includes("a8"));
  assert.ok(!prompt.user.includes("private.example.org"));
});

test("mock briefing route produces new JSON topics through invoke without persisting messages", async (t) => {
  const previous = process.env.YOMU_MOCK;
  const nodeEnv = process.env.NODE_ENV;
  process.env.YOMU_MOCK = "1";
  if (nodeEnv === "production") process.env.NODE_ENV = "test";
  t.after(() => {
    if (previous === undefined) delete process.env.YOMU_MOCK;
    else process.env.YOMU_MOCK = previous;
    process.env.NODE_ENV = nodeEnv;
  });
  const db = setup();
  t.after(() => db.db.close());
  db.settings = {
    ...db.settings,
    ai: {
      revision: 1,
      profiles: [
        { id: "m", name: "mock", provider: "mock", model: "mock-briefing" },
      ],
      assignments: { edition: "m" },
    },
  };
  const articles = [art(1), art(2)];
  for (const a of articles) db.put("articles", a);
  const result = await buildBriefing(db, itemsOf(articles));
  assert.equal(result.generated, true);
  assert.ok(result.topics.length >= 1 && result.topics.length <= 5);
  assert.equal(result.topics[0].kind, "lead");
  assert.deepEqual(result.topics[0].articleIds, ["a1", "a2"]);
  assert.equal(result.summary, "確認用の朝の概要");
  assert.equal(db.all("messages").length, 0);
});

test("skips blocked, muted, stopped, review, read, duplicate, empty-url and stale sources before calling the model", async () => {
  const db = setup();
  configure(db);
  db.put("sources", source("blocked", { blocked: true }));
  db.put("sources", source("muted", { muted: true }));
  db.put("sources", source("stopped", { status: "停止" }));
  db.put("sources", source("review", { status: "要確認" }));
  db.put("sources", source("ok", { title: "安全な源" }));
  const articles = [
    art(1, { sourceId: "blocked", title: "排除1" }),
    art(2, { sourceId: "muted", title: "排除2" }),
    art(3, { sourceId: "ok", muted: true, title: "排除3" }),
    art(4, { sourceId: "ok", title: "排除4" }),
    art(5, { sourceId: "ok", title: "安全な記事" }),
    art(6, { sourceId: "ok", read: true, title: "排除6" }),
    art(7, { sourceId: "ok", duplicateOf: "a5", title: "排除7" }),
    art(8, { sourceId: "ok", url: "", title: "排除8" }),
    art(9, { sourceId: "review", title: "排除9" }),
  ];
  for (const a of articles) db.put("articles", a);
  const items = itemsOf(articles)
    .map((item) => (item.articleId === "a4" ? { ...item, revision: 2 } : item))
    .concat([{ articleId: "missing", revision: 1, title: "排除10" }]);

  let seen: any[] = [];
  const result = await buildBriefing(db, items, async (...args) => {
    seen = args;
    return answer([
      { kind: "lead", title: "見出し", summary: "要点", articles: [1] },
    ]);
  });

  assert.equal(result.generated, true);
  assert.deepEqual(result.topics[0].articleIds, ["a5"]);
  assert.ok(seen[3].every((r: any) => r.articleId === "a5"));
  for (const title of [
    "排除1",
    "排除2",
    "排除3",
    "排除4",
    "排除6",
    "排除7",
    "排除8",
    "排除9",
    "排除10",
  ])
    assert.ok(!seen[2].user.includes(title));
});

test("pins excerpts and links to the frozen revision window", async () => {
  const db = setup();
  configure(db);
  const frozen = art(1, { paragraphs: ["凍結された本文"], revision: 1 });
  db.put("articles", frozen);
  const frozenBody = JSON.stringify({
    id: "a1",
    title: "記事1",
    url: "https://example.org/a1",
    paragraphs: ["凍結された本文"],
    revision: 1,
  });
  db.run(
    "INSERT INTO revisions VALUES(?,?,?,?,?)",
    "a1",
    1,
    "frozen-revision-digest",
    frozenBody,
    NOW - 3600000,
  );
  const items = itemsOf([frozen]);
  db.put("articles", {
    ...frozen,
    revision: 2,
    paragraphs: ["更新後の本文"],
    title: "更新後の題",
  });

  let seen: any[] = [];
  const result = await buildBriefing(db, items, async (...args) => {
    seen = args;
    return answer([
      { kind: "lead", title: "題", summary: "要約", articles: [1] },
    ]);
  });

  assert.equal(result.generated, true);
  assert.deepEqual(result.topics[0].articleIds, ["a1"]);
  assert.ok(
    seen[3].some(
      (r: any) =>
        r.articleId === "a1" &&
        r.revision === 1 &&
        r.quote === "凍結された本文",
    ),
  );
  assert.ok(
    JSON.parse(seen[2].user).articles[0].excerpt.includes("凍結された本文"),
  );
  assert.ok(!seen[2].user.includes("更新後"));
});

test("fallback groups stories, marks updates and discovery, and invents nothing", async () => {
  const db = setup();
  db.put("sources", source("new", { title: "新しい源" }));
  const articles = [
    art(1, {
      storyId: "st1",
      score: 95,
      level: "star",
      paragraphs: ["第一の事実。"],
    }),
    art(2, { storyId: "st1", score: 70, paragraphs: ["第二の事実。"] }),
    art(3, { storyId: "st2", score: 40, paragraphs: ["続報の事実。"] }),
    art(5, {
      storyId: "st3",
      score: 80,
      level: "star",
      paragraphs: ["第三の事実。"],
    }),
    art(6, { storyId: "st3", score: 60, paragraphs: ["第三の続き。"] }),
    art(7, {
      storyId: "st4",
      score: 75,
      level: "star",
      paragraphs: ["第四の事実。"],
    }),
    art(8, { sourceId: "new", score: 10, paragraphs: ["新規の事実。"] }),
  ];
  for (const a of articles) db.put("articles", a);
  db.put("issues", {
    id: "prev",
    title: "朝のブリーフィング",
    at: NOW - 86400000,
    summary: "前回の概要",
    items: [{ articleId: "a3", revision: 1, title: "記事3" }],
    topics: [
      {
        kind: "update",
        title: "前回",
        summary: "前回の話題",
        articleIds: ["a3"],
      },
    ],
  } as any);

  let calls = 0;
  const result = await buildBriefing(db, itemsOf(articles), async () => {
    calls++;
    return "{}";
  });

  assert.equal(calls, 0);
  assert.equal(result.generated, false);
  assert.equal(result.topics.length, 5);
  const lead = result.topics.find((t) => t.kind === "lead")!;
  assert.deepEqual(lead.articleIds, ["a1", "a2"]);
  assert.ok(lead.summary.startsWith("第一の事実。"));
  assert.equal(
    result.topics.find((t) => t.articleIds[0] === "a3")!.kind,
    "update",
  );
  assert.equal(
    result.topics.find((t) => t.articleIds[0] === "a8")!.kind,
    "discover",
  );
  assert.ok(result.summary.includes("朝の概要") === false);
  assert.ok(result.summary.includes(lead.title));
});

test("rejects malformed, duplicate, out-of-range and invalid AI references", async () => {
  const db = setup();
  configure(db);
  const articles = [art(1), art(2), art(3)];
  for (const a of articles) db.put("articles", a);
  const items = itemsOf(articles);
  const bad = [
    "not json",
    JSON.stringify({ summary: "要約", topics: [] }),
    answer([{ kind: "lead", title: "題", summary: "要約", articles: [4] }]),
    answer([{ kind: "lead", title: "題", summary: "要約", articles: [0] }]),
    answer([{ kind: "lead", title: "題", summary: "要約", articles: [1.5] }]),
    answer([{ kind: "lead", title: "題", summary: "要約", articles: [1, 1] }]),
    answer([
      { kind: "lead", title: "題", summary: "要約", articles: [1] },
      { kind: "interest", title: "題2", summary: "要約", articles: [1] },
    ]),
    answer([{ kind: "unknown", title: "題", summary: "要約", articles: [1] }]),
    answer([{ kind: "lead", title: "", summary: "要約", articles: [1] }]),
  ];
  for (const raw of bad) {
    const result = await buildBriefing(db, items, async () => raw);
    assert.equal(result.generated, false);
    assert.ok(result.topics.length >= 1);
    for (const topic of result.topics) {
      for (const id of topic.articleIds)
        assert.ok(["a1", "a2", "a3"].includes(id));
    }
    assert.ok(!JSON.stringify(result).includes("要約"));
  }
});

test("merges AI topics for the same story and falls back when permissions change", async () => {
  const db = setup();
  configure(db);
  const articles = [
    art(1, { storyId: "st" }),
    art(2, { storyId: "st" }),
    art(3),
  ];
  for (const a of articles) db.put("articles", a);
  const items = itemsOf(articles);
  const raw = answer([
    { kind: "lead", title: "同じ話", summary: "まとめ1", articles: [1] },
    {
      kind: "interest",
      title: "別の切り口",
      summary: "まとめ2",
      articles: [2],
    },
    { kind: "interest", title: "別の話題", summary: "まとめ3", articles: [3] },
  ]);
  const merged = await buildBriefing(db, items, async () => raw);
  assert.equal(merged.generated, true);
  assert.equal(merged.topics.length, 2);
  assert.deepEqual(merged.topics[0].articleIds, ["a1", "a2"]);
  assert.equal(merged.topics[0].title, "同じ話");

  const revoked = await buildBriefing(db, items, async (dbArg: Store) => {
    dbArg.put("sources", source("s", { blocked: true }));
    return raw;
  });
  assert.equal(revoked.generated, false);
  assert.deepEqual(revoked.topics, []);

  const fresh = setup();
  configure(fresh);
  for (const a of articles) fresh.put("articles", a);
  const failed = await buildBriefing(fresh, itemsOf(articles), async () => {
    throw new Error("provider down");
  });
  assert.equal(failed.generated, false);
  assert.ok(failed.topics.length >= 1);
});

test("falls back locally when articles become read, revoked or duplicated during AI", async () => {
  const db = setup();
  configure(db);
  db.put("sources", source("revoked"));
  const articles = [
    art(1, { score: 100 }),
    art(2, { sourceId: "revoked", score: 90 }),
    art(3, { score: 80 }),
    art(4, { score: 70 }),
  ];
  for (const a of articles) db.put("articles", a);
  const result = await buildBriefing(
    db,
    itemsOf(articles),
    async (dbArg: Store) => {
      dbArg.put("articles", { ...dbArg.article("a1"), read: true });
      dbArg.put("articles", { ...dbArg.article("a3"), duplicateOf: "a4" });
      dbArg.put("sources", source("revoked", { status: "要確認" }));
      return answer([
        {
          kind: "lead",
          title: "古い題",
          summary: "古い要約",
          articles: [1, 2],
        },
        {
          kind: "interest",
          title: "別の題",
          summary: "別の要約",
          articles: [3],
        },
      ]);
    },
  );
  assert.equal(result.generated, false);
  assert.deepEqual(
    result.topics.map((t) => t.articleIds),
    [["a4"]],
  );
  assert.ok(!JSON.stringify(result).includes("古い題"));
  assert.ok(!JSON.stringify(result).includes("別の題"));
});

test("prompt exposes local seen and discovery signals without leaking history", async () => {
  const db = setup();
  configure(db);
  db.put("sources", source("new", { title: "新しい源" }));
  const prior = art(100, {
    storyId: "st-old",
    read: true,
    title: "秘密の過去記事",
  });
  db.put("articles", prior);
  db.put("issues", {
    id: "prior",
    title: "朝のブリーフィング",
    at: NOW - 86400000,
    summary: "秘密の過去概要",
    generated: false,
    topics: [
      {
        kind: "lead",
        title: "秘密の過去話題",
        summary: "秘密の過去要約",
        articleIds: [prior.id],
      },
    ],
    items: [{ articleId: prior.id, revision: 1, title: prior.title }],
  });
  const articles = [
    art(1, { storyId: "st-old", score: 100 }),
    art(2, { score: 95 }),
    art(3, { score: 90 }),
    art(4, { score: 85 }),
    art(5, { score: 80 }),
    art(6, { sourceId: "new", score: 10, title: "新規候補" }),
  ];
  for (const a of articles) db.put("articles", a);
  let seen: any;
  const result = await buildBriefing(db, itemsOf(articles), async (...args) => {
    seen = args;
    return answer([
      { kind: "lead", title: "題", summary: "要約", articles: [1] },
    ]);
  });
  assert.equal(result.generated, true);
  const payload = JSON.parse(seen[2].user);
  const byTitle = new Map(payload.articles.map((a: any) => [a.title, a]));
  assert.equal((byTitle.get("記事1") as any).seen, true);
  assert.equal((byTitle.get("記事2") as any).seen, false);
  assert.equal((byTitle.get("新規候補") as any).discovery, true);
  assert.ok(seen[2].system.includes("seen"));
  assert.ok(seen[2].system.includes("discovery"));
  assert.ok(!seen[2].user.includes("秘密"));
});

test("bounds history reads and never queries per candidate", async (t) => {
  const db = setup();
  for (let i = 0; i < 300; i++)
    db.put("articles", art(1000 + i, { read: true, tags: ["旅"] }));
  const items: Article[] = [];
  for (let i = 1; i <= 500; i++) {
    const article = art(i);
    db.put("articles", article);
    items.push(article);
  }
  for (let i = 0; i < 20; i++)
    db.put("issues", {
      id: "i" + i,
      title: "朝のブリーフィング",
      at: NOW - (i + 1) * 86400000,
      summary: "",
      generated: false,
      topics: [],
      items: [],
    });
  configure(db);

  const all = t.mock.method(db, "all", () => {
    throw new Error("full library scan");
  });
  const get = t.mock.method(db, "get", () => {
    throw new Error("per-item query");
  });
  const rows = t.mock.method(db, "rows");
  const result = await buildBriefing(db, itemsOf(items), async () =>
    answer([{ kind: "lead", title: "題", summary: "要約", articles: [1] }]),
  );

  assert.equal(result.generated, true);
  assert.equal(all.mock.callCount(), 0);
  assert.equal(get.mock.callCount(), 0);
  const history = rows.mock.calls.filter((call) =>
    call.arguments[0].includes("INDEXED BY library_by_kind"),
  );
  assert.equal(history.length, 2);
  for (const call of history) {
    assert.match(call.arguments[0], /LIMIT \?/);
    assert.ok((call.result?.length ?? 0) <= 200);
  }
  assert.equal(
    history.find((call) => call.arguments[0].includes("kind='issues'"))?.result
      ?.length,
    6,
  );
  assert.equal(
    history.find((call) => call.arguments[0].includes("$.read"))?.result
      ?.length,
    200,
  );
  assert.ok(
    rows.mock.calls.every(
      (call) =>
        !call.arguments[0].includes("ORDER BY seq") ||
        call.arguments[0].includes("LIMIT"),
    ),
  );
});

test("shortlist keeps every distinct story when many sources cover one story", async () => {
  const db = setup();
  configure(db);
  for (let i = 0; i < 8; i++)
    db.put("sources", source("s" + i, { title: "源" + i }));
  const articles: Article[] = [];
  for (let i = 0; i < 120; i++) {
    const a = art(i, {
      sourceId: "s" + (i % 8),
      storyId: "big",
      score: 90,
      published: NOW - i * 1000,
      title: `共通${i}`,
      paragraphs: [`共通本文${i}`],
    });
    db.put("articles", a);
    articles.push(a);
  }
  for (let g = 0; g < 8; g++) {
    const a = art(1000 + g, {
      sourceId: "s0",
      storyId: "g" + g,
      score: 5,
      published: NOW - 60000 - g * 1000,
      title: `独自${g}`,
      paragraphs: [`独自本文${g}`],
    });
    db.put("articles", a);
    articles.push(a);
  }

  let seen: any[] = [];
  const result = await buildBriefing(db, itemsOf(articles), async (...args) => {
    seen = args;
    return answer([
      { kind: "lead", title: "題", summary: "要約", articles: [1] },
    ]);
  });

  assert.equal(result.generated, true);
  const payload = JSON.parse(seen[2].user);
  const titles = payload.articles.map((a: any) => a.title);
  assert.ok(titles.length <= 30);
  assert.equal(new Set(titles).size, titles.length);
  for (let g = 0; g < 8; g++) assert.ok(titles.includes(`独自${g}`));
  assert.ok(titles.some((title: string) => title.startsWith("共通")));

  const byId = new Map(articles.map((a) => [a.id, a]));
  const refs = seen[3];
  assert.equal(new Set(refs.map((r: any) => r.articleId)).size, refs.length);
  for (const ref of refs) {
    const a = byId.get(ref.articleId);
    assert.ok(a);
    assert.equal(ref.revision, a!.revision);
    assert.equal(a!.paragraphs[ref.paragraph], ref.quote);
  }
  const topicIds = result.topics.flatMap((t) => t.articleIds);
  assert.equal(new Set(topicIds).size, topicIds.length);
});
