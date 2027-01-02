import test from "node:test";
import assert from "node:assert/strict";
import { planAgent, decideAgent } from "../services/ai/agent.ts";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";
import { apply, configure } from "../services/host/library.ts";
import { responseSchema } from "../services/ai/schema.ts";

process.env.YOMU_MOCK = "1";
function fixture() {
  const db = new Store();
  const fetched: string[] = [];
  const collector = new Collector(db, async (url) => {
    assert.equal(db.db.isTransaction, false);
    fetched.push(url);
    const items = Array.from(
      { length: 24 },
      (_, i) =>
        `<item><guid>${i}</guid><title>Ship ${i}</title><link>/notes/${i}</link><description>非公開の資料</description></item>`,
    ).join("");
    const text = url.endsWith("/essay")
      ? "<article><p>長い記事です。十分な長さの具体的な内容を持つ記事がここにあります。船旅の記録です。</p></article>"
      : `<rss version="2.0"><channel><title>Harbor</title>${items}</channel></rss>`;
    return { url, headers: {}, bytes: Buffer.from(text), status: 200 };
  });
  const plan = (intent: object, question = "整理して", thread?: string) =>
    planAgent(
      db,
      { question, provider: "mock", thread },
      async (_, provider, prompt, refs, purpose) => {
        assert.equal(provider, "mock");
        assert.equal(purpose, "AGENT");
        assert.deepEqual(refs, []);
        assert.doesNotMatch(prompt.user, /非公開|example\.org|Ship/);
        return JSON.stringify(intent);
      },
    );
  const decide = (id: string, accept = true) =>
    decideAgent(db, collector, "device", { id, accept });
  return { db, collector, fetched, plan, decide };
}
test("global assistant works without articles and only applies the reviewed change once", async () => {
  const { db, plan, decide } = fixture();
  assert.ok(responseSchema("AGENT", []).required.includes("action"));
  const a = await plan({ action: "times", value: "08:30" });
  assert.equal(a.agent?.state, "review");
  assert.ok(db.settings.times.includes("07:30"));
  await decide(a.id, false);
  assert.equal((await decide(a.id)).agent?.state, "declined");
  assert.ok(db.settings.times.includes("07:30"));
  const b = await plan({ action: "times", value: "08:30" });
  await decide(b.id);
  assert.deepEqual(db.settings.times, ["08:30"]);
  configure(db, { times: ["10:30"] });
  assert.equal((await decide(b.id)).agent?.state, "applied");
  assert.deepEqual(db.settings.times, ["10:30"]);
  const c = await plan({ action: "learning", value: "off" });
  configure(db, { days: 7 });
  await assert.rejects(decide(c.id), /変わりました/);
  assert.equal(db.settings.enabled, true);
  const d = await plan({ action: "days", value: "21" });
  db.now = () => d.at + 16 * 60000;
  assert.equal((await decide(d.id)).agent?.state, "failed");
  assert.equal(db.settings.days, 7);
  await assert.rejects(plan({ action: "settings", value: "webhook" }));
  await assert.rejects(plan({ action: "times", value: "75:00" }));
  await assert.rejects(
    plan({ action: "times", value: "08:00,18:30" }),
    /HH:mm/,
  );
  const view = await plan({ action: "overview" });
  assert.match(view.agent!.details.join("\n"), /朝のブリーフィング/);
  const off = await plan({ action: "times", value: "" });
  assert.equal(off.agent?.state, "review");
  await decide(off.id);
  assert.deepEqual(db.settings.times, []);
});
test("mock agent recognizes 朝のブリーフィング time changes", async () => {
  const { db } = fixture();
  const reply = await planAgent(db, {
    provider: "mock",
    question: "朝のブリーフィングの時刻を 08:00 に変更して",
    web: false,
  });
  assert.equal(reply.agent?.state, "review");
  assert.match(reply.agent!.details[0], /08:00/);
});
test("the model cannot supply a URL, and registration is claimed before fetching", async () => {
  const { db, fetched, plan, decide } = fixture();
  const missing = await plan({
    action: "subscribe",
    value: "https://example.org/feed",
  });
  assert.equal(missing.agent?.state, "answer");
  await assert.rejects(
    plan({ action: "later" }, "https://example.org/essay?token=fake"),
  );
  await assert.rejects(
    plan({ action: "subscribe", url: "https://example.org" }),
  );
  const proposal = await plan(
    { action: "subscribe", value: "旅" },
    "https://example.org/feed を購読",
  );
  assert.equal(fetched.length, 0);
  const first = decide(proposal.id);
  assert.equal((await decide(proposal.id)).agent?.state, "running");
  assert.equal((await first).agent?.state, "applied");
  assert.equal(db.all("sources")[0].folder, "旅");
  const count = fetched.length;
  await decide(proposal.id);
  assert.equal(fetched.length, count);
  const move = await plan({ action: "folder", query: "Harbor", value: "船" });
  await decide(move.id);
  assert.equal(db.all("sources")[0].folder, "船");
  const later = await plan(
    { action: "later" },
    "https://example.org/essay をあとで読むに追加",
  );
  assert.equal((await decide(later.id)).agent?.state, "applied");
  assert.ok(db.all("articles").some((a) => a.saved));
});
test("local selection carries into a follow-up without sending documents and rejects stale batches", async () => {
  const { db, collector, plan, decide } = fixture();
  await collector.subscribe({ url: "https://example.org/feed" });
  const found = await plan(
    { action: "search", scope: "unread", query: "Ship" },
    "未読を探して",
  );
  assert.equal(found.agent?.details.length, 20);
  const tag = await plan(
    { action: "tag", scope: "previous", value: "旅" },
    "それに旅タグ",
    found.thread,
  );
  assert.equal(tag.agent?.details.length, 20);
  assert.equal(
    db.all("articles").filter((a) => a.tags.includes("旅")).length,
    0,
  );
  await decide(tag.id);
  assert.equal(
    db.all("articles").filter((a) => a.tags.includes("旅")).length,
    20,
  );
  const read = await plan(
    { action: "read", scope: "previous" },
    "既読にして",
    found.thread,
  );
  const a = db.article(read.agent!.items![0]);
  apply(db, "other", [
    {
      id: "newer",
      target: a.id,
      base: a.version,
      field: "manual",
      value: "star",
    },
  ]);
  await assert.rejects(decide(read.id), /変わりました/);
  assert.ok(db.all("articles").every((a) => !a.read));
  const next = await plan(
    { action: "read", scope: "previous" },
    "既読にして",
    found.thread,
  );
  await decide(next.id);
  assert.equal(db.all("articles").filter((a) => a.read).length, 20);
  assert.equal(
    db.find("", undefined, { scope: "unread", limit: 20 }).length,
    4,
  );
  assert.equal(
    db.find("", undefined, { scope: "starred", limit: 20 }).length,
    1,
  );
});

test("a Japanese instruction attached to a URL survives masking", async () => {
  const { db, fetched } = fixture();
  for (const task of ["を購読して", "をあとで読むに追加"]) {
    const url = "https://example.org/essay";
    const reply = await planAgent(db, {
      question: url + task,
      provider: "mock",
    });
    assert.equal(reply.agent?.state, "review");
    assert.equal(reply.agent.details[0], url);
    assert.match(reply.text, task.includes("購読") ? /購読/ : /あとで読む/);
  }
  assert.equal(fetched.length, 0);
});

test("the previous user link can be clarified, never a generated link", async () => {
  const { plan, decide, db, fetched } = fixture();
  const question = await plan(
    { action: "answer", text: "購読しますか？" },
    "https://example.org/feed",
  );
  const approval = await plan(
    { action: "subscribe" },
    "それを購読して",
    question.thread,
  );
  assert.equal(fetched.length, 0);
  assert.equal(approval.agent?.details[0], "https://example.org/feed");
  await decide(approval.id);
  assert.equal(db.all("sources").length, 1);
});
test("changing article translation uses an existing named profile and leaves RSS alone", async () => {
  const { db, plan, decide } = fixture();
  configure(db, {
    ai: {
      revision: 0,
      profiles: [
        { id: "lib", name: "Default", provider: "mock", model: "mock-fast" },
        { id: "trans", name: "Fast", provider: "mock", model: "mock-long" },
      ],
      assignments: { default: "lib" },
    },
  });
  const preview = await plan({ action: "translationProfile", value: "Fast" });
  assert.match(preview.agent!.details[0], /mock-long/);
  await decide(preview.id);
  assert.equal(db.settings.ai?.assignments.translation, "trans");
  assert.equal(db.settings.ai?.assignments.default, "lib");
  assert.equal(db.settings.ai?.assignments.rssTranslation, undefined);
});
