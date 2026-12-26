// Disposable local Compose instance only. Exercise the real production cookie
// through the loopback listener behind the VPN TLS terminator.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const local = "http://127.0.0.1:8787";
const origin = "https://yomu.localhost";
const env = execFileSync(
  "docker",
  ["compose", "exec", "-T", "host", "printenv", "YOMU_ORIGIN"],
  { encoding: "utf8" },
);
assert.equal(env.trim(), origin);
const index = await fetch(local + "/");
assert.ok(index.ok);
const html = await index.text();
assert.match(html, /<html/i);
const css = [...html.matchAll(/href="(\/assets\/[^"]+\.css)"/g)];
assert.ok(css.length, "SSR is missing the reader stylesheet");
for (const [, file] of css) {
  const response = await fetch(local + file);
  assert.equal(response.status, 200, file);
  assert.match(response.headers.get("content-type"), /text\/css/);
  assert.match(await response.text(), /\.workspace/);
}
const code = execFileSync(
  "docker",
  ["compose", "exec", "-T", "host", "node", "services/host/admin.ts", "pair"],
  { encoding: "utf8" },
).trim();
const pair = await fetch(local + "/v1/pair", {
  method: "POST",
  headers: { origin, "x-yomu": "1", "content-type": "application/json" },
  body: JSON.stringify({ code, web: true, name: "compose smoke" }),
});
assert.ok(pair.ok);
const setCookie = pair.headers.get("set-cookie") || "";
for (const flag of ["Secure", "HttpOnly", "SameSite=Strict"])
  assert.ok(setCookie.includes(flag));
assert.ok(!("token" in (await pair.json())));
const cookie = setCookie.split(";")[0];
const changes = () =>
  fetch(local + "/v1/changes?after=0", { headers: { cookie } });
assert.equal((await changes()).status, 200);
const logout = (site) =>
  fetch(local + "/v1/logout", {
    method: "POST",
    headers: {
      origin: site,
      cookie,
      "x-yomu": "1",
      "content-type": "application/json",
    },
    body: "{}",
  });
assert.equal((await logout("https://example.org")).status, 403);
assert.equal((await logout(origin)).status, 200);
assert.equal((await changes()).status, 401);
console.log(
  "Web, proxy, production cookie, origin guard and device revocation OK",
);
