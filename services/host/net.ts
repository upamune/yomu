import { lookup } from "node:dns/promises";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import ipaddr from "ipaddr.js";
import robotsParser from "robots-parser";
import { need, Problem } from "./store.ts";
export function publicAddress(ip: string) {
  const addr = ipaddr.process(ip);
  return (
    addr.range() === "unicast" &&
    (addr.kind() === "ipv4" || (addr.toByteArray()[0] & 224) === 32)
  );
}
export function validateURL(raw: string) {
  const u = new URL(raw);
  need(
    ["https:", "http:"].includes(u.protocol) &&
      !u.port &&
      !u.username &&
      !u.password &&
      raw.length <= 4096,
    "公開 HTTP(S) URL を指定してください",
  );
  return u;
}
export type Reply = {
  url: string;
  status: number;
  headers: Record<string, string>;
  bytes: Buffer;
};
export async function request(
  raw: string,
  headers: Record<string, string> = {},
  post?: string,
  media?: (chunk: Buffer) => Promise<void>,
  timeoutMs?: number,
): Promise<Reply> {
  const u = validateURL(raw);
  const hostname = u.hostname.replace(/^\[|\]$/g, "");
  const answers = await Promise.race([
    lookup(hostname, { all: true }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(Error("DNS timeout")), 5000).unref(),
    ),
  ]);
  need(
    answers.length && answers.every((a) => publicAddress(a.address)),
    "非公開ネットワークには接続できません",
  );
  const { address, family } = answers[0];
  return new Promise((resolve, reject) => {
    const req = (u.protocol === "https:" ? https : http)(
      u,
      {
        agent: false,
        method: post ? "POST" : "GET",
        family,
        lookup: (_name, _opts, done) => done(null, address, family),
        signal: AbortSignal.timeout(timeoutMs ?? (media ? 600000 : 14000)),
        headers: {
          "user-agent": "Yomu/1.0",
          "accept-encoding": "gzip, deflate, br",
          ...headers,
        },
      },
      async (res) => {
        try {
          const encoding = res.headers["content-encoding"];
          const decoder =
            encoding === "gzip"
              ? createGunzip()
              : encoding === "br"
                ? createBrotliDecompress()
                : encoding === "deflate"
                  ? createInflate()
                  : null;
          const stream = decoder ? res.pipe(decoder) : res;
          if (decoder) res.on("error", (e) => decoder.destroy(e));
          const chunks: Buffer[] = [];
          let n = 0;
          for await (const chunk of stream) {
            n += chunk.length;
            if (media && res.statusCode === 200) {
              if (n > 512 * 1024 * 1024)
                throw new Problem("音声が512 MiBを超えました", 413);
              await media(chunk);
              continue;
            }
            if (n > 4 * 1024 * 1024) throw new Problem("取得上限を超えました");
            chunks.push(chunk);
          }
          const safe: Record<string, string> = {};
          for (const k of [
            "content-type",
            "cache-control",
            "location",
            "etag",
            "last-modified",
            "retry-after",
          ])
            if (typeof res.headers[k] === "string") safe[k] = res.headers[k];
          resolve({
            url: raw,
            status: res.statusCode ?? 0,
            headers: safe,
            bytes: Buffer.concat(chunks),
          });
        } catch (e) {
          res.destroy();
          reject(e);
        }
      },
    );
    req.on("socket", (socket) =>
      socket.once("connect", () => {
        if (
          !socket.remoteAddress ||
          !ipaddr
            .process(socket.remoteAddress)
            .match(ipaddr.process(address) as never, family === 4 ? 32 : 128)
        )
          socket.destroy(Error("peer mismatch"));
      }),
    );
    req.on("error", reject);
    req.end(post);
  });
}
// Only an unavailable page can become a link-only bookmark. URL, network
// boundary, redirect and size validation errors must still reach the caller.
export class PageUnavailable extends Problem {}

type SiteRequest =
  | { kind?: "document"; headers?: Record<string, string>; origin?: string }
  | { kind: "manual" }
  | { kind: "image" }
  | { kind: "audio"; write: (chunk: Buffer) => Promise<void> };

const redirects = new Set([301, 302, 303, 307, 308]);

export function createSiteFetcher(send: typeof request = request) {
  async function loadRules(path: string) {
    // Image CDNs can redirect the entire origin, including /robots.txt,
    // under a versioned path. Apply the rules to the original origin.
    const origin = new URL(path).origin;
    let res = await send(path);
    for (let i = 0; i < 5 && redirects.has(res.status); i++) {
      const location = res.headers.location;
      const next = location && URL.parse(location, res.url);
      if (!next || next.origin !== origin) break;
      res = await send(validateURL(next.href).href);
    }
    if (res.status === 403) return "forbidden" as const;
    if (![200, 404, 410].includes(res.status))
      throw new PageUnavailable("robots.txt を確認できません");
    return robotsParser(path, res.status === 200 ? res.bytes.toString() : "");
  }

  // Share the rules lookup, never the decision for a particular path or use.
  const robots = new Map<
    string,
    { until: number; rules: ReturnType<typeof loadRules> }
  >();
  async function permit(u: URL, kind: SiteRequest["kind"]) {
    const path = u.origin + "/robots.txt";
    let entry = robots.get(path);
    if (!entry || entry.until <= Date.now()) {
      entry = { until: Date.now() + 3600000, rules: loadRules(path) };
      if (robots.size >= 500) robots.clear();
      robots.set(path, entry);
    }
    const rules = await entry.rules.catch((error) => {
      if (robots.get(path) === entry) robots.delete(path);
      throw error;
    });
    // Some public CDNs return 403 for a missing robots.txt (RFC 9309 section 2.3.1.3).
    if (rules === "forbidden") {
      entry.until = Math.min(entry.until, Date.now() + 60_000);
      if (kind !== "image" && kind !== "manual")
        throw new PageUnavailable("robots.txt を確認できません");
      return;
    }
    if (rules.isAllowed(u.href, "Yomu") === false)
      throw new PageUnavailable("巡回が許可されていません");
  }

  return async function fetchSite(raw: string, options: SiteRequest = {}) {
    const origin = "origin" in options ? options.origin : undefined;
    let headers = "headers" in options ? (options.headers ?? {}) : {};
    const media = options.kind === "audio" ? options.write : undefined;
    let url = validateURL(raw);
    for (let i = 0; i < 5; i++) {
      need(!origin || url.origin === origin, "許可外の接続先です");
      await permit(url, options.kind);
      const result = await send(url.href, headers, undefined, media);
      if (!redirects.has(result.status)) return result;
      const next = validateURL(
        new URL(need(result.headers.location), url).href,
      );
      need(next.protocol === "https:" || url.protocol === "http:");
      if (next.origin !== url.origin) {
        need(!url.search && !new URL(raw).search, "秘密 URL の転送は禁止です");
        headers = {};
      }
      url = next;
    }
    throw new Problem("転送回数の上限です");
  };
}
export const fetchSite = createSiteFetcher();

export function decode(reply: Reply) {
  const encoding =
    /charset=["']?([\w-]+)/i.exec(reply.headers["content-type"] || "")?.[1] ??
    /encoding=["']([\w-]+)/i.exec(
      reply.bytes.subarray(0, 128).toString(),
    )?.[1] ??
    "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(reply.bytes);
}
