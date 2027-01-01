// Exercise Firefox's event page, tab creation and authenticated, same-origin
// save in an isolated profile. WebDriver BiDi installs only the test copy.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { firefox } from "playwright";

const dir = mkdtempSync(join(tmpdir(), "yomu-firefox-"));
const fixture = join(dir, "fixture");
cpSync(join(import.meta.dirname, "dist/firefox"), fixture, { recursive: true });
const file = join(fixture, "manifest.json");
const manifest = JSON.parse(readFileSync(file));
assert.equal(manifest.version, readFileSync("VERSION", "utf8").trim());
assert.equal(manifest.host_permissions, undefined);
manifest.host_permissions = ["http://127.0.0.1/*"];
writeFileSync(file, JSON.stringify(manifest));

const finished = Promise.withResolvers();
const calls = [];
const server = createServer(async (req, res) => {
  if (req.url === "/offline.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.setHeader(
      "Set-Cookie",
      "fixture=yes; HttpOnly; SameSite=Strict; Path=/",
    );
    return res.end("// test reader");
  }
  if (req.url === "/v1/later") {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;
    calls.push([
      req.method,
      req.headers.origin,
      req.headers["x-yomu"],
      req.headers.cookie,
      JSON.parse(body),
    ]);
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ id: "example", saved: true }));
  }
  if (req.url.startsWith("/result/")) finished.resolve(req.url);
  res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
// Supply a fixture tab instead of driving the native toolbar. The actual UI
// and worker still have to load and complete a save and a memo.
appendFileSync(
  join(fixture, "options.js"),
  `
await browser.storage.local.set({origin:"${origin}"});
await browser.tabs.create({url:browser.runtime.getURL("popup.html"),active:false});
`,
);
appendFileSync(
  join(fixture, "browser.js"),
  `
if (location.pathname === "/popup.html") {
  ext.tabs.query = async () => [{id:(await browser.tabs.getCurrent()).id,url:"https://example.org/trip#port",title:"旅"}];
}
`,
);
appendFileSync(
  join(fixture, "popup.js"),
  `
if (document.body.dataset.state==="saved") {
  note.value="港で読み返す";
  await send(true);
}
await fetch("${origin}/result/"+document.body.dataset.state);
`,
);
const proc = spawn(
  firefox.executablePath(),
  [
    "--profile",
    dir,
    "--no-remote",
    "--headless",
    "--remote-debugging-port",
    "0",
    "about:blank",
  ],
  { stdio: ["ignore", "pipe", "pipe"] },
);
const endpoint = Promise.withResolvers();
for (const stream of [proc.stderr, proc.stdout]) {
  createInterface({ input: stream }).on("line", (line) => {
    if (line.includes("WebDriver BiDi listening"))
      endpoint.resolve(line.split(" ").at(-1));
  });
}
let socket;
async function check() {
  socket = new WebSocket((await endpoint.promise) + "/session");
  await once(socket, "open");
  let id = 0;
  async function command(method, params) {
    socket.send(JSON.stringify({ id: ++id, method, params }));
    const [event] = await once(socket, "message");
    const reply = JSON.parse(event.data);
    assert.equal(reply.type, "success", reply.message);
    return reply.result;
  }
  const { capabilities } = await command("session.new", {
    capabilities: { alwaysMatch: {} },
  });
  const installed = await command("webExtension.install", {
    extensionData: { type: "path", path: fixture },
  });
  assert.equal(
    installed.extension,
    manifest.browser_specific_settings.gecko.id,
  );
  assert.equal(await finished.promise, "/result/saved");
  const entry = { url: "https://example.org/trip", shared: true };
  const request = ["POST", origin, "1", "fixture=yes"];
  assert.deepEqual(calls, [
    [...request, entry],
    [...request, { ...entry, saveNote: "港で読み返す" }],
  ]);
  console.log(
    "Firefox",
    capabilities.browserVersion,
    "authenticated save and memo OK",
  );
}
const timeout = AbortSignal.timeout(30000);
try {
  await Promise.race([
    check(),
    once(timeout, "abort").then(() => timeout.throwIfAborted()),
  ]);
} finally {
  socket?.close();
  const exit = once(proc, "exit");
  if (proc.kill()) await exit;
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
