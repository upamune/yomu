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
  type Claim,
} from "../services/delivery/jobs.ts";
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
test("generation fence, fixed batch, rollback injection, empty interval and replay", () => {
  const { db, tick, add } = setup();
  add(1);
  const old = claim(db, "main", 1)!;
  tick(90001);
  assert.equal(finish(db, old), false);
  add(3);
  const next = claim(db, "main", 2)!;
  assert.equal(finish(db, old), false);
  db.db.exec(
    "CREATE TRIGGER inject BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'disconnect'); END;",
  );
  assert.throws(() => finish(db, next), /disconnect/);
  assert.equal(db.one("SELECT cursor FROM series")?.cursor, 0);
  assert.equal(db.all("issues").length, 0);
  db.db.exec("DROP TRIGGER inject");
  assert.equal(finish(db, next), true);
  assert.equal(finish(db, next), false);
  assert.equal(db.all("issues")[0].items.length, 2);
  assert.equal(db.one("SELECT cursor FROM series")?.cursor, 2);
  finish(db, claim(db, "main", 2)!);
  finish(db, claim(db, "main", 3)!);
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
  assert.equal(job.slot, Date.parse("2026-10-30T09:30Z"));
  finish(db, job);
  assert.equal(claim(db), undefined);
});
test("independent pause, uncertain outcome held, manual resend stable, changed permissions", async () => {
  const { db, add, tick } = setup();
  db.settings = { ...db.settings, webhook: email };
  add(1);
  finish(db, claim(db, "main", 1)!);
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
  finish(db, claim(db, "main", 1)!);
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
        jobs[now.owner] = claim(db, "main", now.pending[now.owner])!;
      } else if (now.db.cursor > before.db.cursor)
        assert.ok(finish(db, jobs[before.owner]));
      else if (before.owner && !now.owner) tick(90001);
      for (const w of [1, 2])
        if (
          before.pending[w] &&
          !now.pending[w] &&
          now.db.cursor === before.db.cursor
        )
          assert.equal(finish(db, jobs[w]), false);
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
