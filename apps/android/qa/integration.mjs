// Run from the repository root after building Blood. This server has no scheduler,
// outbound HTTP, persistent database or real AI provider.
import { readFileSync } from "node:fs";
import { api } from "../../../services/host/api.ts";
import { code } from "../../../services/host/auth.ts";
import { Collector } from "../../../services/host/collector.ts";
import { Store } from "../../../services/host/store.ts";

if (process.env.NODE_ENV === "production") throw Error("Use development mode");
process.env.YOMU_MOCK = "1";
const db = new Store();
const paragraph = "乗り場で手続きを済ませたら、改札の前でお待ちください。大きな荷物をお持ちの方は少し早めにお越しください。";
const feed = `<rss version="2.0"><channel><title>瀬戸内航路</title>
${["朝の便の出発時刻を変更します", "春のダイヤ改正のお知らせ", "港へのアクセス"].map(
  (title, i) => `<item><guid>${i}</guid><title>${title}</title><link>https://example.test/${i}</link>
    <description><![CDATA[<p>朝の便は午前 7 時 15 分に出発します。</p>${Array.from(
      {length: 15}, (_, n) => `<p>${n+1}. ${paragraph}</p>`).join("")}]]></description></item>`
).join("")}</channel></rss>`;

const collector = new Collector(db, async (url) => {
  if (url.endsWith("favicon.ico")) return {
    url, status: 200, headers: {"content-type": "image/jpeg"},
    bytes: readFileSync("prototype/images/ferry.jpg")
  };
  return {url, status: 200, headers: {}, bytes: Buffer.from(feed)};
});
await collector.subscribe({url: "https://example.test/feed", folder: "旅行"});
const server = api(db, collector);
server.on("request", (req, res) => {
  res.once("finish", () => console.log(req.method, req.url.split("?")[0], res.statusCode));
});
server.listen(process.env.YOMU_ANDROID_EPHEMERAL ? 0 : 4838, "127.0.0.1", () => {
  if (process.env.YOMU_ANDROID_EPHEMERAL) {
    console.log(JSON.stringify({port: server.address().port, ...code(db)}));
    return;
  }
  console.log("Pair over adb reverse tcp:4838 tcp:4838 using", code(db).code);
});
