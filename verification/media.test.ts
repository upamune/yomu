import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { api } from "../services/host/api.ts";
import { issue } from "../services/host/auth.ts";
import { Collector } from "../services/host/collector.ts";
import { createSiteFetcher, type Reply } from "../services/host/net.ts";
import { Store } from "../services/host/store.ts";

process.env.YOMU_MOCK = "1";
const cdn = "https://cdn.example.org";
const image = { kind: "image" } as const;
function reply(
  url: string,
  status: number,
  body = "",
  headers: Reply["headers"] = {},
): Reply {
  return { url, status, headers, bytes: Buffer.from(body) };
}

test("manual reads and images share a robots lookup without granting access to background jobs", async () => {
  const requests: string[] = [];
  const load = createSiteFetcher(async (url) => {
    requests.push(new URL(url).pathname);
    return reply(url, url.endsWith("/robots.txt") ? 403 : 200);
  });
  await Promise.all([
    load(cdn + "/1.jpg", image),
    load(cdn + "/article", { kind: "manual" }),
  ]);
  await assert.rejects(load(cdn + "/feed"), /robots/);
  await assert.rejects(
    load(cdn + "/audio", { kind: "audio", write: async () => {} }),
    /robots/,
  );
  assert.deepEqual(requests, ["/robots.txt", "/1.jpg", "/article"]);
});

test("versioned CDN redirects follow same-origin robots rules, including explicit exclusions", async () => {
  const load = createSiteFetcher(async (url) => {
    if (url === cdn + "/robots.txt")
      return reply(url, 301, "", { location: "/v2/robots.txt" });
    if (url === cdn + "/v2/robots.txt")
      return reply(url, 200, "User-agent: *\nDisallow: /v2/private/");
    if (url === cdn + "/a.jpg")
      return reply(url, 302, "", { location: "/v2/private/a.jpg" });
    assert.equal(url, cdn + "/v2/b.jpg");
    return reply(url, 200);
  });
  await assert.rejects(load(cdn + "/a.jpg", image), /巡回が許可/);
  assert.equal((await load(cdn + "/v2/b.jpg", image)).status, 200);
  for (const location of ["/robots.txt", "https://elsewhere.test/robots.txt"]) {
    let count = 0;
    const unavailable = createSiteFetcher(async (url) => {
      assert.equal(url, cdn + "/robots.txt");
      assert(++count <= 6);
      return reply(url, 301, "", { location });
    });
    await assert.rejects(unavailable(cdn + "/b.jpg", image), /robots/);
  }
});

test("a CDN can publish new rules after a short 403 cache interval", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let checks = 0;
  const load = createSiteFetcher(async (url) => {
    if (!url.endsWith("/robots.txt")) return reply(url, 200);
    return ++checks === 1
      ? reply(url, 403)
      : reply(url, 200, "User-agent: *\nDisallow: /");
  });
  await load(cdn + "/a.jpg", image);
  t.mock.timers.tick(59_000);
  await load(cdn + "/b.jpg", image);
  t.mock.timers.tick(1_000);
  await assert.rejects(load(cdn + "/c.jpg", image), /巡回が許可/);
  assert.equal(checks, 2);
});

test("overlapping image requests share work and a failed request can be retried", async (t) => {
  const db = new Store();
  t.after(() => db.db.close());
  let calls = 0;
  const collector = new Collector(db, async (url) => {
    if (++calls === 1) throw Error("timeout");
    return reply(url, 200);
  });
  const get = () => collector.fetchImage(cdn + "/a.jpg");
  await Promise.all([
    assert.rejects(get(), /timeout/),
    assert.rejects(get(), /timeout/),
  ]);
  assert.equal(calls, 1);
  const results = await Promise.all([get(), get()]);
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200],
  );
  assert.equal(calls, 2);
  await get();
  assert.equal(calls, 3);
});

test("image redirects check explicit rules at the destination and cannot forward secret URLs", async () => {
  const dest = "https://store.example.org";
  const load = createSiteFetcher(async (url) => {
    if (url === cdn + "/robots.txt") return reply(url, 403);
    if (url === dest + "/robots.txt")
      return reply(url, 200, "User-agent: Yomu\nDisallow: /private/");
    if (url.startsWith(cdn + "/"))
      return reply(url, 302, "", { location: dest + "/private/a.png" });
    assert.equal(url, dest + "/public/b.png");
    return reply(url, 200);
  });
  await assert.rejects(load(cdn + "/a.png", image), /巡回が許可/);
  assert.equal((await load(dest + "/public/b.png", image)).status, 200);
  await assert.rejects(load(cdn + "/a.png?token=example", image), /秘密 URL/);
});

test("temporary failures checking robots.txt block images and can be retried", async () => {
  const responses = [401, 429, 503, 0, 404];
  const load = createSiteFetcher(async (url) => {
    if (url !== cdn + "/robots.txt") return reply(url, 200);
    const status = responses.shift();
    if (!status) throw Error("timeout");
    return reply(url, status);
  });
  for (let i = 0; i < 3; i++)
    await assert.rejects(load(cdn + "/a.jpg", image), /robots/);
  await assert.rejects(load(cdn + "/a.jpg", image), /timeout/);
  assert.equal((await load(cdn + "/a.jpg", image)).status, 200);
});

test("stored inline photos work through the device proxy, but forbidden images and HTML do not", async (t) => {
  const db = new Store();
  let status = 200,
    type = "image/jpeg";
  const load = createSiteFetcher(async (url) => {
    if (url === cdn + "/robots.txt") return reply(url, 403);
    if (url.endsWith("/robots.txt")) return reply(url, 404);
    if (url === cdn + "/boat.jpg")
      return reply(url, status, "photo", { "content-type": type });
    return reply(
      url,
      200,
      `<html><article><h1>Port</h1><p>Arrival.</p><img src="${cdn}/boat.jpg"><p>Departure.</p></article></html>`,
      { "content-type": "text/html" },
    );
  });
  await assert.rejects(load(cdn + "/feed"), /robots/);
  const a = await new Collector(db, load).later(
    { url: "https://example.org/port" },
    "phone",
  );
  const server = api(db, new Collector(db, load)).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.db.close();
  });
  const { token } = issue(db, "phone", "device", []);
  const port = (server.address() as AddressInfo).port;
  const get = () =>
    fetch(`http://127.0.0.1:${port}/v1/media/inline/${a.revision}/0/${a.id}`, {
      headers: { Authorization: "Bearer " + token },
    });
  const photo = await get();
  assert.equal(photo.status, 200);
  assert.equal(await photo.text(), "photo");
  status = 403;
  assert.equal((await get()).status, 404);
  status = 200;
  type = "text/html";
  assert.equal((await get()).status, 404);
});
