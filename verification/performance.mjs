import { Store } from "../services/host/store.ts";
import { ingest, apply } from "../services/host/library.ts";
import { claim, finish, rss } from "../services/delivery/jobs.ts";
import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
// Count Store reads (including one) separately from writes. Each round starts
// with an independent in-memory database. Wall time is informational only.
const limits = {
  new500: 8,
  repeat500: 2,
  read500: 5,
  claim1k: 8,
  finish1k: 6,
  rss1k: 6,
};
const all = [];
for (let i = 0; i < 4; i++) {
  const db = new Store();
  db.now = () => 1800000000000;
  db.run("UPDATE series SET last=0");
  db.settings = {
    ...db.settings,
    email: { enabled: true, mode: "edition", filter: "all" },
  };
  const ny = 500;
  const base = {
    id: "sea",
    title: "海",
    folder: "旅",
    blocked: false,
    render: false,
    muted: false,
    url: "https://example.org",
    status: "正常",
  };
  const feed = {
    title: "海",
    items: Array.from({ length: ny }, (_, i) => ({
      guid: String(i),
      title: "朝の出発の時刻は何時でしょうか" + i,
      url: "https://example.org/" + i,
      tags: ["旅"],
      paragraphs: ["航海日誌".repeat(100)],
      published: 1700000000000 + i * 60000,
    })),
  };
  db.put("sources", base);
  const another = { ...base, id: "sky" };
  db.put("sources", another);
  ingest(db, another, feed);
  db.run(
    "INSERT INTO devices VALUES('d','hash','dev','device','[]',NULL,?,0)",
    db.now() + 1e6,
  );
  db.run("INSERT INTO feeds VALUES('rss','d','',1)");
  let count = 0,
    write = 0;
  const rows = db.rows.bind(db),
    run = db.run.bind(db);
  db.rows = (...args) => {
    count++;
    return rows(...args);
  };
  db.run = (...args) => {
    write++;
    return run(...args);
  };
  const data = {};
  function time(name, f) {
    count = write = 0;
    const s = performance.now(),
      v = f();
    const ms = performance.now() - s;
    assert.ok(
      count <= limits[name],
      name + " used " + count + " reads (limit " + limits[name] + ")",
    );
    if (name === "finish1k")
      assert.ok(write <= 30, "issue item inserts must be batched");
    data[name] = { reads: count, writes: write, ms };
    return v;
  }
  assert.equal(
    time("new500", () => ingest(db, base, feed)),
    500,
  );
  assert.equal(
    time("repeat500", () => ingest(db, base, feed)),
    0,
  );
  const ops = db
    .all("articles")
    .slice(0, 500)
    .map((a) => ({
      field: "read",
      id: a.id,
      target: a.id,
      base: a.version,
      value: true,
    }));
  assert.equal(time("read500", () => apply(db, "d", ops)).conflicts.length, 0);
  const job = time("claim1k", () => claim(db, "main", 1));
  assert.equal(job.batch.items.length, 1000);
  assert.ok(time("finish1k", () => finish(db, job)));
  assert.match(
    time("rss1k", () => rss(db, "rss")),
    /example.org/,
  );
  db.db.close();
  if (i) all.push(data);
}
for (const k of Object.keys(limits)) {
  const { reads, writes } = all[0][k];
  const median = all.map((v) => v[k].ms).sort((a, b) => a - b)[1];
  console.log(
    k,
    reads,
    "reads,",
    writes,
    "writes,",
    median.toFixed(1),
    "ms median",
  );
}
