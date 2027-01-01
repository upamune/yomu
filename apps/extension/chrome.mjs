// Only the disposable profile gets pre-granted test origins. Chrome does not
// display its native permissions prompt or toolbar in headless mode.
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { Store } from "../../services/host/store.ts";
import { Collector } from "../../services/host/collector.ts";
import { api } from "../../services/host/api.ts";
import { code } from "../../services/host/auth.ts";

process.env.YOMU_MOCK = "1";
process.env.NODE_ENV = "test";
const db = new Store();
let mode = "normal";
const calls = [];
const collector = new Collector(db, async (url) => ({
  url,
  status: 200,
  headers: {},
  bytes: Buffer.from(
    "<article><h1>旅の記録</h1><p>夜明けの船で海を渡った。</p></article>",
  ),
}));
const host = api(db, collector);
const server = createServer((req, res) => {
  if (req.url === "/v1/later") {
    calls.push(req.headers.origin);
    if (mode === "denied")
      return res
        .writeHead(302, { Location: "https://example.org/sign-in" })
        .end();
    if (mode === "error") return res.writeHead(503).end();
    if (mode === "slow")
      return setTimeout(() => host.emit("request", req, res), 500);
  }
  if (req.url === "/offline.js") {
    res.setHeader("content-type", "text/javascript; charset=utf-8");
    return res.end(
      readFileSync(new URL("../web/public/offline.js", import.meta.url)),
    );
  }
  if (req.url.startsWith("/v1/")) return host.emit("request", req, res);
  res.setHeader("content-type", "text/html");
  res.end("<title>yomu</title><p>test reader</p>");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = (process.env.YOMU_ORIGIN =
  "http://127.0.0.1:" + server.address().port);
const folder = mkdtempSync(join(tmpdir(), "yomu-chrome-"));
const extension = join(folder, "extension");
cpSync(join(import.meta.dirname, "dist", "chrome"), extension, { recursive: true });
const file = join(extension, "manifest.json");
const manifest = JSON.parse(readFileSync(file));
assert.equal(manifest.host_permissions, undefined);
assert.equal(manifest.version, readFileSync("VERSION", "utf8").trim());
manifest.host_permissions = ["http://127.0.0.1/*", "https://example.org/*"];
writeFileSync(file, JSON.stringify(manifest));
const context = await chromium.launchPersistentContext(
  join(folder, "profile"),
  {
    channel: "chromium",
    headless: true,
    locale: "ja-JP",
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  },
);
try {
  context.setDefaultTimeout(7000);
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const root = new URL(".", worker.url()).href;
  async function until(read) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const value = await read();
      if (value) return value;
      await wait(50);
    }
    throw Error("Timed out waiting for " + read);
  }
  const settings = await until(() =>
    context.pages().find((p) => p.url() === root + "options.html"),
  );
  const errors = [];
  context.on("weberror", (e) => errors.push(e.error().message));
  const site = "https://example.org";
  const worst =
    "👩🏽‍🚀 旅の記録 アイスランドの港を歩く — " +
    "InternationalPhotographyExhibition2027/".repeat(10);
  await context.route(site + "/**", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body:
        "<title>" +
        (route.request().url().includes("long")
          ? worst
          : "雨の朝、始発の船で島へ渡る") +
        "</title>",
    }),
  );
  await settings.locator("input").fill("http://example.org");
  await settings.locator("button").click();
  await settings.getByText(/HTTPS URL/).waitFor();
  await settings.locator("input").fill(origin);
  const [reader] = await Promise.all([
    context.waitForEvent("page"),
    settings.locator("button").click(),
  ]);
  await reader.waitForURL(origin + "/");
  const page = await context.newPage();
  const show = async () => {
    await page.bringToFront();
    const [popup] = await Promise.all([
      context.waitForEvent("page", (p) => p.url() === root + "popup.html"),
      worker.evaluate(() =>
        chrome.tabs.create({
          url: chrome.runtime.getURL("popup.html"),
          active: false,
        }),
      ),
    ]);
    return popup;
  };
  await page.goto(site + "/essay#private");
  const noLogin = await show();
  await noLogin.locator('[data-state="login"]').waitFor();
  await noLogin.close();
  assert.equal(
    await reader.evaluate(
      async (pin) =>
        (
          await fetch("/v1/pair", {
            method: "POST",
            headers: { "X-Yomu": "1", "Content-Type": "application/json" },
            body: JSON.stringify({
              code: pin,
              name: "Chrome fixture",
              web: true,
            }),
          })
        ).ok,
      code(db).code,
    ),
    true,
  );
  const save = await show();
  await save.locator('[data-state="saved"]').waitFor();
  assert.equal(db.all("articles").length, 1);
  const [article] = db.all("articles");
  assert.equal(article.url, site + "/essay");
  assert.equal(article.saved, true);
  assert.equal(reader.url(), origin + "/");
  const note = save.locator("textarea");
  await note.fill("あとで読む理由 🛳");
  mode = "error";
  await save.locator("#memo button").click();
  await save.getByText("再試行").waitFor();
  assert.equal(await note.inputValue(), "あとで読む理由 🛳");
  mode = "normal";
  await save.locator("#action").click();
  await save.getByText("メモを保存しました").waitFor();
  assert.equal(db.article(article.id).memos[0].text, "あとで読む理由 🛳");
  const [opened] = await Promise.all([
    context.waitForEvent("page"),
    save.locator("#action").click(),
  ]);
  await opened.waitForURL(origin + "/?view=saved&item=" + article.id);
  await opened.close();
  await save.close();
  await reader.close();
  const again = await show();
  await again.locator('[data-state="saved"]').waitFor();
  assert.equal(db.all("articles").length, 1);
  await again.close();
  mode = "denied";
  const expired = await show();
  await expired.locator('[data-state="login"]').waitFor();
  await expired.close();
  const count = calls.length;
  await page.goto(site + "/unshareable?token=fixture");
  const invalid = await show();
  await invalid.locator('[data-state="invalid"]').waitFor();
  assert.equal(calls.length, count);
  await invalid.close();
  mode = "slow";
  await page.goto(site + "/long");
  const closed = await show();
  await closed.locator('[data-state="saving"]').waitFor();
  const top = (popup) =>
    popup.locator("footer").evaluate((el) => el.getBoundingClientRect().top);
  const before = await top(closed);
  await closed.close();
  await until(() => db.all("articles").length === 2);
  await until(
    () => !context.pages().some((p) => p.url().includes("/offline.js")),
  );
  assert.equal(db.all("articles").length, 2);
  assert.ok(calls.every((value) => value === origin));
  mode = "normal";
  const restored = await show();
  await restored.locator('[data-state="saved"]').waitFor();
  assert.equal(await top(restored), before);
  assert.equal(await restored.locator("#title").textContent(), worst);
  for (const width of [352, 390, 1440]) {
    await restored.setViewportSize({ width, height: 800 });
    assert.ok(
      await restored.evaluate(() => document.body.scrollWidth <= innerWidth),
    );
  }
  await restored.close();
  // A normal tab does not exercise Chrome's popup auto-sizing algorithm.
  await page.bringToFront();
  await worker.evaluate(() => chrome.action.openPopup());
  const size = await until(() =>
    settings.evaluate(() => {
      const [popup] = chrome.extension.getViews({ type: "popup" });
      if (popup?.document.body?.dataset.state === "saved")
        return [popup.innerWidth, popup.document.body.scrollWidth];
    }),
  );
  assert.deepEqual(size, [352, 352]);
  assert.deepEqual(errors, []);
  console.log(
    "Chrome save, memo, deep link, session expiry, retry and popup dismissal OK",
  );
} finally {
  await context.close();
  server.close();
  db.db.close();
  rmSync(folder, { force: true, recursive: true });
}
