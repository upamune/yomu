// Integration-only HTTP server, one in-memory database per invocation.
// External network and delivery workers are never started.
import { createServer, request } from "node:http";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
delete process.env.PLAMO_API_KEY;
delete process.env.FIREWORKS_API_KEY;
delete process.env.OLLAMA_API_KEY;
delete process.env.YOMU_BRIDGE_PROVIDERS;
if (process.argv.includes("--decision")) {
  delete process.env.YOMU_OLLAMA_CLI;
  process.env.YOMU_BRIDGE_PROVIDERS = "ollama-cloud";
}
process.env.YOMU_MOCK = "1";
process.env.NODE_ENV = "test";
process.env.YOMU_ORIGIN = "http://127.0.0.1:3399";
const { api } = await import("../../../services/host/api.ts");
const { Store } = await import("../../../services/host/store.ts");
const { Collector } = await import("../../../services/host/collector.ts");
const { code } = await import("../../../services/host/auth.ts");
const { vampTransport } = await import("../../../services/ai/vamp.ts");
vampTransport.request = (url, headers, post) => {
  const valid =
    !post &&
    url === "https://inference.example.com/v1/models" &&
    new Headers(headers).get("authorization") === "Bearer fixture-only";
  return Promise.resolve({
    url,
    status: valid ? 200 : 401,
    headers: {},
    bytes: Buffer.from(
      valid ? JSON.stringify({ data: [{ id: "lab/team/chat" }] }) : "denied"
    ),
  });
};
// Exercise continuation and offline replay with small deterministic fixtures.
class FixtureStore extends Store {
  changes(after) {
    return super.changes(after, 8192);
  }
}
const db = new FixtureStore();
let version = -1;
const paragraphs = Array.from(
  { length: 36 },
  (_, i) =>
    `<p>第${i}区間。港から街を歩く。小さな広場を北に折れると、青い屋根の待合室と朝のフェリー乗り場が見えてきます。</p>`
).join("");
const articles = () =>
  Array.from(
    { length: 3 },
    (_, i) =>
      `<item><guid>${i}</guid><link>/posts/${i}</link><title>航海日誌 ${i}（第${version}版）</title><description><![CDATA[<p>明日の始発は 6 時です。</p><p>気温は ${12 + version} 度です。</p>${paragraphs}]]></description><category>旅</category></item>`
  ).join("");
let fetchedEssay = false;
function excerpt(url) {
  const lead = "<p>朝の港に着きました。</p><p>ここから船に乗ります。</p>";
  return Promise.resolve({
    url,
    status: 200,
    headers: {},
    bytes: Buffer.from(
      String(url).endsWith("/feed")
        ? `<rss version="2.0"><channel><title>紀行</title><item><guid>trip</guid><link>/trip</link><title>潮風の旅</title><description><![CDATA[${lead}]]></description></item></channel></rss>`
        : `<html><head><meta property="og:image" content="/card.png"></head><body><article>${lead}<h2 id="share-trips">航路の共有 <a href="#share-trips">#</a></h2><p>対岸に着きました。</p></article></body></html>`
    ),
  });
}
function fetchFixture(url) {
  if (String(url) === "https://example.org/posts/0") {
    return Promise.resolve({
      url,
      status: 200,
      headers: {},
      bytes: Buffer.from(
        '<html><head><link rel="alternate" type="application/rss+xml" href="/feed"></head><article><h1>朝の港</h1><p>出航の一時間前から雨。</p></article></html>'
      ),
    });
  }
  if (String(url) === "https://example.org/essay") {
    const extra = fetchedEssay
      ? "<h2>客室</h2><button>送信</button><p>朝の到着です。</p><figure><img src='/boat.jpg' alt='白い船'><figcaption>港に着いた船</figcaption></figure>"
      : "";
    fetchedEssay = true;
    return Promise.resolve({
      url,
      status: 200,
      headers: {},
      bytes: Buffer.from(
        `<html><main><h1>船のデッキ</h1><p>夜の港から出発しました。</p>${extra}</main></html>`
      ),
    });
  }
  const feed = String(url).endsWith("/feed");
  const plain = String(url).endsWith("/news");
  if (feed) {
    version += 1;
  }
  return Promise.resolve({
    url,
    status: feed || plain ? 200 : 404,
    headers: {},
    bytes: Buffer.from(
      feed
        ? `<rss version="2.0"><channel><title>紀行</title>${articles()}</channel></rss>`
        : `<html><head><title>新聞</title></head><body>${Array.from({ length: 5 }, (_, i) => `<article><h2><a href="/stories/${i}">記事タイトル ${i}</a></h2></article>`).join("")}</body></html>`
    ),
  });
}
const collector = new Collector(
  db,
  process.argv.includes("--excerpt") ? excerpt : fetchFixture
);
if (process.argv.includes("--episode")) {
  const feed = new Collector(db, (url) =>
    Promise.resolve({
      url,
      status: 200,
      headers: {},
      bytes: Buffer.from(
        '<rss xmlns:itunes="urn:i"><channel><title>港</title><item><title>島への航路</title><guid>island</guid><enclosure type="audio/mpeg" url="https://example.org/show.mp3"/><itunes:duration>01:30:00</itunes:duration></item></channel></rss>'
      ),
    })
  );
  await feed.subscribe({ url: "https://example.org/radio.xml", folder: "" });
}
const { prepareNext } = await import("../../../services/ai/brief.ts");
setInterval(() => {
  void collector.expandNext();
  void prepareNext(db);
}, 150).unref();
const { mockTranslations } =
  await import("../../../verification/mock-translations.mjs");
mockTranslations(db);
const host = api(db, collector);
host.listen(0, "127.0.0.1", () => {
  const proxy = createServer((req, res) => {
    const target = request(
      {
        method: req.method,
        headers: req.headers,
        path: req.url,
        host: "127.0.0.1",
        port: req.url.startsWith("/v1/") ? host.address().port : 3398,
      },
      (remote) => {
        res.writeHead(remote.statusCode, remote.headers);
        remote.pipe(res);
      }
    );
    target.on("error", () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(target);
  });
  proxy.listen(3399, "127.0.0.1", () => console.log(code(db).code));
});
