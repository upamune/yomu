import { chromium } from "playwright";
import { createServer, request } from "node:http";
import { unlinkSync } from "node:fs";

export type Resource = (url: string) => Promise<{ type: string; body: Buffer }>;
export async function render(url: string, html: string, resource: Resource) {
  const browser = await chromium.launch({
    executablePath: process.env.YOMU_CHROMIUM,
    chromiumSandbox: true,
    timeout: 12000,
    args: ["--disable-background-networking", "--disable-extensions"],
  });
  const timer = setTimeout(() => void browser.close(), 18000);
  try {
    const context = await browser.newContext({
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    const page = await context.newPage();
    let count = 0,
      size = 0;
    await context.routeWebSocket("**/*", (ws) => ws.close());
    await context.route("**/*", async (route) => {
      const r = route.request();
      try {
        if (
          ++count > 50 ||
          r.method() !== "GET" ||
          new URL(r.url()).origin !== new URL(url).origin
        )
          return await route.abort();
        if (r.isNavigationRequest()) {
          if (r.frame() !== page.mainFrame() || count !== 1)
            return await route.abort();
          return await route.fulfill({
            body: html,
            contentType: "text/html;charset=utf-8",
          });
        }
        if (!["script", "xhr", "fetch"].includes(r.resourceType()))
          return await route.abort();
        const data = await resource(r.url());
        size += data.body.length;
        if (size > 8000000) return await route.abort();
        await route.fulfill({ body: data.body, contentType: data.type });
      } catch {
        await route.abort().catch(() => {});
      }
    });
    await page.goto(url, { waitUntil: "networkidle", timeout: 14000 });
    const result = await page.content();
    if (Buffer.byteLength(result) > 4194304) throw Error("DOM too large");
    return result;
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}
// No IP network in the renderer. Each job receives a capability for a single origin.
if (process.argv[2] === "listen") {
  const path = "/run/yomu/browser";
  try {
    unlinkSync(path);
  } catch {}
  createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const { url, html, id } = JSON.parse(Buffer.concat(chunks).toString());
      res.end(
        await render(
          url,
          html,
          (src) =>
            new Promise((resolve, reject) => {
              const r = request(
                {
                  socketPath: "/run/yomu/egress",
                  path: "/" + id,
                  method: "POST",
                },
                (response) => {
                  const b: Buffer[] = [];
                  response.on("data", (chunk) => b.push(chunk));
                  response.on("end", () =>
                    response.statusCode === 200
                      ? resolve({
                          body: Buffer.concat(b),
                          type:
                            response.headers["content-type"] || "text/plain",
                        })
                      : reject(Error("denied")),
                  );
                },
              );
              r.on("error", reject);
              r.end(src);
            }),
        ),
      );
    } catch {
      res.writeHead(502);
      res.end();
    }
  }).listen(path);
}
