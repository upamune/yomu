// Opt-in smoke test. Never open the user's library or download an article.
import assert from "node:assert/strict";
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { configure } from "../services/host/library.ts";
import { ask } from "../services/ai/chat.ts";
import { translate } from "../services/ai/translate.ts";
import { prepareNext } from "../services/ai/brief.ts";

process.env.YOMU_LOCAL_OLLAMA_MODEL ||= "qwen2.5:1.5b";
const db = new Store();
try {
  configure(db, { later: { minimum: 80, provider: "ollama" } });
  const collector = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<html><article><h1>The first ferry</h1><p>The first ferry leaves the port at 7:15 in the morning.</p><p>The crossing takes 35 minutes.</p></article></html>",
    ),
  }));
  const a = await collector.later({ url: "https://example.org/ferry" }, "test");
  assert.equal(a.reading.brief.status, "queued");
  console.time("summary");
  await prepareNext(db);
  console.timeEnd("summary");
  const { brief } = db.article(a.id).reading;
  assert.equal(brief.status, "ready");
  assert.match(brief.summary, /[ぁ-ん]/u);
  assert.ok(brief.questions.length && brief.topics.length);
  console.time("answer");
  const reply = await ask(db, {
    provider: "ollama",
    articleIds: [a.id],
    question: "朝の始発は何時に出発しますか？",
  });
  console.timeEnd("answer");
  assert.match(reply.text, /[ぁ-ん]/u);
  assert.match(reply.text.normalize("NFKC"), /7[:時]15/u);
  assert.ok(
    reply.citations.some((c) => c.articleId === a.id && c.paragraph === 0),
  );
  console.time("translation");
  const tr = await translate(db, {
    provider: "ollama",
    articleId: a.id,
    revision: a.revision,
  });
  console.timeEnd("translation");
  assert.equal(tr.paragraphs.length, 2);
  assert.match(tr.paragraphs[0], /[ぁ-ん]/u);
  assert.match(tr.paragraphs[1].normalize("NFKC"), /35\s*分/u);
  const late = new Collector(db, async (url) => ({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      "<html><article><h1>The last ferry</h1><p>The last ferry leaves the port at 8:00 in the evening.</p><p>The crossing takes 30 minutes.</p></article></html>",
    ),
  }));
  const b = await late.later({ url: "https://example.org/last" }, "test");
  await prepareNext(db);
  const last = db.article(b.id).reading.brief.summary.normalize("NFKC");
  assert.match(last, /(?:夜|午後|夕方)\s*8(?:時|:00)|20(?:時|:00)/u);
  assert.doesNotMatch(last, /18(?:時|:00)/u);
  console.log(
    "OK: local save, Japanese summary, questions, cited answer and paragraph translation",
  );
} finally {
  db.db.close();
}
