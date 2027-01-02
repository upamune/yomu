import { isIP } from "node:net";
import { Marked } from "marked";
import { z } from "zod";
import type { Source } from "../../packages/contracts/api.ts";
import { endsInExcerpt, intake } from "./intake.ts";
import { mediumSource } from "./medium.ts";
import { decode, request, type fetchSite, type Reply } from "./net.ts";
import { articleText, parseFeed, readerBody } from "./parse.ts";
import { singleSource } from "./join-feed.ts";
import type { Store } from "./store.ts";

const response = z.object({
  code: z.literal(200),
  data: z.object({
    url: z.url(),
    finalUrl: z.url().optional(),
    httpStatus: z.literal(200),
    title: z.string().max(500).optional(),
    content: z.string(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
});
const markdown = new Marked({ renderer: { html: () => "" } });

export function canShareSource(s: Source) {
  return (
    !s.blocked &&
    s.status !== "停止" &&
    !s.url.includes("…") &&
    !URL.parse(s.url)?.search
  );
}

// Even a public page may have a signed or user-specific link. Never forward
// query strings, local hosts, or a page already assigned to a restricted feed.
function publicLink(db: Store, url: string) {
  const u = URL.parse(url);
  if (
    !u ||
    !/^https?:$/.test(u.protocol) ||
    u.port ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !u.hostname.includes(".") ||
    isIP(u.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|home|lan|ts\.net|r\.jina\.ai)\.?$/i.test(
      u.hostname,
    ) ||
    /\/(?:login|signin|oauth|auth|invite|reset-password)(?:\/|$)/i.test(
      u.pathname,
    )
  )
    return false;
  // Check the standalone source and every feed carrying this exact URL
  // in a single indexed query, including after following a redirect.
  const sources = db.rows(
    `SELECT body FROM library WHERE kind='sources' AND body IS NOT NULL AND id IN
     (SELECT ? UNION SELECT source FROM headlines WHERE url=?)`,
    singleSource(u),
    url,
  );
  return sources.every(({ body }) => canShareSource(JSON.parse(body)));
}

export function jinaReader(
  db: Store,
  permitted: () => boolean = () => true,
  send: typeof request = request,
) {
  return async (url: string, original = url) => {
    const allowed = () =>
      permitted() &&
      publicLink(db, url) &&
      (original === url || publicLink(db, original));
    if (!allowed()) return;
    try {
      const reply = await send("https://r.jina.ai/" + url, {
        Accept: "application/json",
        "X-Return-Format": "markdown",
        "X-Timeout": "8",
      });
      if (reply.status !== 200) return;
      const { data } = response.parse(JSON.parse(reply.bytes.toString()));
      if (
        data.url !== url ||
        Buffer.byteLength(data.content) > intake.articleBytes ||
        !allowed()
      )
        return;
      return data;
    } catch {
      // Timeouts, quota exhaustion and invalid responses leave local text intact.
      return;
    }
  };
}
export type Reader = ReturnType<typeof jinaReader>;

// Medium publishes recent stories as RSS even when the HTML needs a browser.
// Match the post ID, never the order, title or a URL supplied by the feed.
export async function readMedium(url: string, load: typeof fetchSite) {
  const source = mediumSource(new URL(url));
  if (!source?.id) return;
  try {
    const { feed, id } = source;
    const reply = await load(feed, { origin: new URL(feed).origin });
    if (reply.status !== 200 || reply.url !== feed) return;
    const entry = parseFeed(decode(reply), feed).items.find((item) => {
      const target = URL.parse(item.url);
      return (
        target &&
        mediumSource(target)?.id === id &&
        (!item.guid ||
          item.guid === "https://medium.com/p/" + id ||
          item.guid === item.url)
      );
    });
    if (
      entry &&
      !entry.partial &&
      entry.paragraphs.length &&
      !endsInExcerpt(entry.paragraphs)
    )
      return entry;
  } catch {
    // An unavailable or malformed feed must not prevent reading the public HTML.
  }
}

const loading =
  /^(?:loading(?: (?:the )?(?:page|article|content))?|(?:please )?enable javascript(?: to .{1,120})?|読み込み中|ロード中)[.…。\s]*$/i;
const restricted =
  /(?:<input[^>]*type=["']?password|<title>[^<]*(captcha|just a moment|sign in|log in|ログイン)|(?:sign in|log in|subscribe) to (?:continue|read|view)|ログインして続きを|会員限定記事|有料記事です)/i;

function textLength(paragraphs: string[]) {
  return paragraphs.reduce((length, text) => length + text.length, 0);
}

export async function readArticle(
  raw: string,
  original: string,
  reply: Reply,
  reader?: Reader,
  prior: string[] = [],
): Promise<ReturnType<typeof articleText>> {
  const url = reply.url;
  const local = articleText(raw, url);
  if (local.paragraphs.length === 1 && loading.test(local.paragraphs[0]))
    local.paragraphs = [];
  const length = textLength(local.paragraphs);
  const previous = textLength(prior);
  if (
    !reader ||
    local.episode ||
    reply.status !== 200 ||
    (length > 0 && !endsInExcerpt(local.paragraphs) && length >= previous) ||
    /(?:private|no-store)/i.test(reply.headers["cache-control"] ?? "") ||
    restricted.test(raw)
  )
    return local;
  const data = await reader(url, original);
  if (
    !data ||
    (data.finalUrl && data.finalUrl !== url) ||
    restricted.test(data.content)
  )
    return local;
  try {
    const title = local.title || data.title?.trim() || "";
    const body = readerBody(
      markdown.parse(data.content, { async: false }),
      url,
      title,
    );
    const full = body.paragraphs.join(" ").trim();
    // A longer sign-in screen or navigation dump is not an expansion.
    const lead = local.paragraphs[0]
      ?.replace(
        /(?:read more|continue reading|続きを読む|もっと読む|…|\.{3}).*$/i,
        "",
      )
      .trim()
      .slice(0, 48);
    if (
      textLength(body.paragraphs) <= Math.max(length, previous) ||
      (lead && !full.includes(lead)) ||
      loading.test(full) ||
      endsInExcerpt(body.paragraphs)
    )
      return local;
    return {
      title,
      author: local.author,
      image: local.image ?? body.inserts?.find((i) => i.kind === "photo")?.url,
      ...body,
    };
  } catch {
    // Respect the same structure and intake limits as the native parser.
    return local;
  }
}
