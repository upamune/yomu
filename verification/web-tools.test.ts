import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { planAgent } from "../services/ai/agent.ts";
import { ask, bridgeJob, completeJob } from "../services/ai/chat.ts";
import { responseSchema } from "../services/ai/schema.ts";
import {
  fetchPage,
  pageURL,
  research,
  searchResults,
  searchTerms,
  webSearch,
} from "../services/ai/web-tools.ts";

process.env.YOMU_MOCK = "1";
const query = "RSS specification";
const hit = {
  url: "https://example.org/spec",
  title: "RSS 仕様",
  content: "配信に使う形式です。",
};
const hits = JSON.stringify({
  results: [hit, { ...hit, url: "https://example.org/unused" }],
});
const plan = JSON.stringify({ query });
async function fixture() {
  const db = new Store();
  const collector = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<rss><channel><title>港</title><item><guid>1</guid><title>運航案内</title><description>時刻表の更新を RSS で知る。</description><link>/boat</link></item></channel></rss>",
    ),
  }));
  const source = await collector.subscribe({ url: "https://example.org/feed" });
  const req = {
    articleIds: [db.all("articles")[0].id],
    question: "これ何？",
    selection: "RSS",
    paragraph: 0,
    provider: "mock",
    web: true,
  };
  return { db, source, req };
}

test("web research is per turn and only the planned keywords go to search", async () => {
  const { db, req } = await fixture();
  const steps: string[] = [];
  db.now = () => 1000;
  const answer = await ask(
    db,
    req,
    "CHAT",
    async (_, provider, prompt, _refs, purpose) => {
      steps.push(purpose);
      assert.equal(db.db.isTransaction, false);
      assert.equal(provider, "mock");
      if (purpose === "WEB_QUERY") {
        const input = JSON.parse(prompt.user);
        assert.equal(input.documents[0].text, "RSS");
        assert.equal(input.title, "運航案内");
        return plan;
      }
      if (purpose === "WEB_SEARCH") {
        assert.deepEqual(prompt, { system: "", user: query });
        return hits;
      }
      const docs = JSON.parse(prompt.user).documents;
      assert.equal(docs[1].number, 2);
      assert.equal(docs[1].text, hit.content);
      assert.equal(docs[1].site, "example.org");
      assert.doesNotMatch(prompt.user, /https:/);
      return JSON.stringify({ text: "配信の規格です。", citations: [2, 1, 2] });
    },
  );
  assert.deepEqual(steps, ["WEB_QUERY", "WEB_SEARCH", "WEB_CHAT"]);
  assert.equal(answer.citations.length, 1);
  assert.equal(answer.citations[0].quote, "RSS");
  assert.deepEqual(answer.web, {
    query,
    sources: [{ title: hit.title, url: hit.url }],
  });
  const messages = db.all("messages");
  assert.ok(answer.at > messages.find((m) => m.role === "user")!.at);
  assert.doesNotMatch(JSON.stringify(messages), /unused|配信に使う形式/);
  const local = await ask(
    db,
    { ...req, web: false, thread: answer.thread },
    "CHAT",
    async (_, __, prompt, ___, purpose) => {
      assert.equal(purpose, "CHAT");
      assert.equal(JSON.parse(prompt.user).documents.length, 1);
      return JSON.stringify({ text: "時刻表", citations: [1] });
    },
  );
  assert.equal(local.web, undefined);
});

test("URL mode reads one public page through the article extractor and skips planning and search", async () => {
  const unavailable = async (): Promise<never> =>
    assert.fail("unexpected search");
  const result = await research("この " + hit.url + "を読んで。", {
    plan: unavailable,
    search: unavailable,
    page: (url) =>
      fetchPage(url, async (raw) => {
        assert.equal(raw, hit.url);
        return {
          url: raw,
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
          bytes: Buffer.from(
            "<title>RSS 仕様</title><nav>メニュー</nav><article><p>記事の更新を伝える仕組みについて詳しく解説します。新しい記事の見出しを一覧で受け取れます。</p></article>",
          ),
        };
      }),
  });
  assert.equal(result.query, undefined);
  assert.match(result.results[0].content, /記事の更新/);
  assert.doesNotMatch(result.results[0].content, /メニュー/);
  assert.equal(
    pageURL("https://example.org/wiki/Foo_(bar)"),
    "https://example.org/wiki/Foo_(bar)",
  );
  await assert.rejects(
    fetchPage(hit.url, async (url) => ({
      url,
      status: 200,
      headers: { "content-type": "image/png" },
      bytes: Buffer.alloc(1),
    })),
  );
});

test("discard non-public and credential-bearing links and refuse unsafe searches", async () => {
  for (const url of [
    "file:///tmp/text",
    "http://localhost/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://test.local/",
    "https://user:pass@example.org/",
    "https://example.org/?access_token=value",
    hit.url + " " + hit.url,
  ]) {
    assert.throws(() => pageURL(url));
  }
  for (const value of ["", "user@example.org", hit.url, "x".repeat(161)])
    assert.throws(() => searchTerms(value));
  assert.deepEqual(
    searchResults(
      JSON.stringify({
        results: [null, { ...hit, url: "http://127.0.0.1/" }, hit, hit],
      }),
    ),
    [hit],
  );
  await assert.rejects(
    research("RSS", {
      plan: async () => plan,
      search: async () => '{"results":[]}',
    }),
    /見つかりません/,
  );
  const { db, source, req } = await fixture();
  await assert.rejects(
    ask(db, req, "CHAT", async (_, __, ___, ____, purpose) => {
      assert.equal(purpose, "WEB_QUERY");
      db.put("sources", { ...source, blocked: true });
      return plan;
    }),
    /AI に送信できません/,
  );
  assert.deepEqual(db.all("messages"), []);
});

test("global web turns are read-only, remember the web topic and ignore proposed actions", async () => {
  const db = new Store();
  const settings = db.settings;
  const req = { question: "定時便を変更して", provider: "mock", web: true };
  const answer = await planAgent(db, req, async (_, __, ___, ____, purpose) => {
    if (purpose === "WEB_QUERY") return plan;
    if (purpose === "WEB_SEARCH") return hits;
    assert.equal(purpose, "WEB_CHAT");
    return JSON.stringify({
      text: "RSS 仕様について",
      citations: [1],
      action: "times",
      value: "00:01",
    });
  });
  assert.deepEqual(answer.agent, { state: "answer", details: [] });
  assert.equal(answer.web?.sources[0].url, hit.url);
  assert.deepEqual(db.settings, settings);
  await assert.rejects(
    planAgent(
      db,
      { ...req, thread: answer.thread, question: "いつから？" },
      async (_, __, prompt, ___, purpose) => {
        if (purpose === "WEB_QUERY") {
          assert.equal(
            JSON.parse(prompt.user).history.at(-1).text,
            answer.text,
          );
          return plan;
        }
        if (purpose === "WEB_SEARCH") return hits;
        return JSON.stringify({ text: "回答", citations: [3] });
      },
    ),
    /Too big/,
  );
});

test("search sends just the query and result limit, and never forwards a key to the daemon", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(String(init.body)), { query, max_results: 5 });
    assert.equal(
      new Headers(init.headers).get("authorization"),
      url.startsWith("https://") ? "Bearer fixture" : null,
    );
    return calls.length === 1
      ? new Response(null, { status: 404 })
      : new Response(hits);
  });
  assert.equal(await webSearch(query), hits);
  await webSearch(query, "fixture");
  assert.deepEqual(calls, [
    "http://127.0.0.1:11434/api/experimental/web_search",
    "http://127.0.0.1:11434/api/web_search",
    "https://ollama.com/api/web_search",
  ]);
});

test("separate bridges see only their input, preserve provenance and clear failed pending answers", async () => {
  const { db, req } = await fixture();
  process.env.YOMU_BRIDGE_PROVIDERS = "chatgpt,ollama-cloud";
  try {
    for (const valid of [true, false]) {
      const waiting = ask(db, { ...req, provider: "chatgpt" });
      const planner = bridgeJob(db, "chatgpt");
      assert.equal(planner.purpose, "WEB_QUERY");
      completeJob(db, "chatgpt", planner.id, plan);
      await tick();
      const search = bridgeJob(db, "ollama-cloud");
      assert.equal(search.purpose, "WEB_SEARCH");
      assert.deepEqual(search.prompt, { system: "", user: query });
      assert.deepEqual(search.paragraphs, []);
      completeJob(db, "ollama-cloud", search.id, hits);
      await tick();
      const job = bridgeJob(db, "chatgpt");
      assert.equal(job.purpose, "WEB_CHAT");
      const schema = responseSchema(job.purpose, job.paragraphs, job.prompt);
      assert.equal(
        JSON.parse(JSON.stringify(schema)).properties.citations.items.maximum,
        3,
      );
      completeJob(
        db,
        "chatgpt",
        job.id,
        JSON.stringify({ text: "回答", citations: [valid ? 2 : 4] }),
      );
      const answer = await waiting;
      assert.ok(!answer.pending);
      if (valid) assert.equal(answer.web?.sources[0].url, hit.url);
      else assert.match(answer.text, /回答を確認できません/);
    }
  } finally {
    delete process.env.YOMU_BRIDGE_PROVIDERS;
  }
});
