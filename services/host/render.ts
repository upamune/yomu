import { createServer, request } from "node:http";
import { unlinkSync } from "node:fs";
import { fetchSite } from "./net.ts";
import { need, token } from "./store.ts";
const grants = new Map<string, { origin: string; remaining: number }>();
export function egress() {
  const path = "/run/yomu/egress";
  try {
    unlinkSync(path);
  } catch {}
  return createServer(async (req, res) => {
    try {
      const auth = need(grants.get(req.url!.slice(1)));
      need(auth.remaining-- > 0);
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        need(raw.length < 4096);
      }
      const r = await fetchSite(raw, { origin: auth.origin });
      need(r.status === 200);
      res.setHeader("Content-Type", r.headers["content-type"] || "text/plain");
      res.end(r.bytes);
    } catch {
      res.writeHead(403);
      res.end();
    }
  }).listen(path);
}
export async function rendered(url: string, html: string): Promise<string> {
  need(
    process.env.YOMU_LOCAL_WEB !== "1",
    "この Mac では JavaScript による描画をオフにしてください",
    422,
  );
  const u = new URL(url);
  need(!u.search, "秘密 URL はレンダリングできません");
  const id = token();
  grants.set(id, { origin: u.origin, remaining: 50 });
  try {
    return await new Promise<string>((resolve, reject) => {
      const r = request(
        {
          socketPath: "/run/yomu/browser",
          method: "POST",
          signal: AbortSignal.timeout(32000),
        },
        (res) => {
          let size = 0;
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => {
            size += chunk.length;
            if (size > 4194304) res.destroy(Error("too large"));
            else chunks.push(chunk);
          });
          res.on("error", reject);
          res.on("end", () =>
            res.statusCode === 200
              ? resolve(Buffer.concat(chunks).toString())
              : reject(Error("render failed")),
          );
        },
      );
      r.on("error", reject);
      r.end(JSON.stringify({ id, url, html }));
    });
  } finally {
    grants.delete(id);
  }
}
