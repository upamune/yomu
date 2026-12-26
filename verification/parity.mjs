// Run from the repo root or pipe to node --input-type=module in /app/services.
import assert from "node:assert/strict";
import { Collector } from "../services/host/collector.ts";
import { Store } from "../services/host/store.ts";
import { apply } from "../services/host/library.ts";
const db = new Store();
db.now = () => 1798329600000;
const url = "https://example.org/yomu.xml";
let title = "朝の便";
const reader = new Collector(db, async () => ({
  url,
  headers: {},
  status: 200,
  bytes: Buffer.from(
    `<rss version="2.0"><channel><title>航路</title><item><guid>morning</guid><link>/morning</link><title>${title}</title><category>旅</category></item></channel></rss>`,
  ),
}));
const source = await reader.subscribe({ url });
const [article] = db.all("articles");
apply(db, "test", [
  {
    id: "reaction",
    field: "feedback",
    target: article.id,
    base: article.version,
    value: "more",
  },
]);
title = "朝の便・更新";
await reader.refresh(source.id);
assert.equal((await reader.refresh(source.id)).count, 0);
const { id, revision, score, level } = db.article(article.id);
assert.deepEqual(
  { id, revision, score, level },
  {
    id: "5b1ba114dd572d732ce05895a5762ec8b1a911067a99a73d86b7558526b71077",
    revision: 2,
    score: 72,
    level: "highlight",
  },
);
console.log(JSON.stringify({ id, revision, score, level }));
