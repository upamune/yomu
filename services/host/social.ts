import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import type { Article } from "../../packages/contracts/api.ts";
import { threadsLink } from "./threads.ts";
import { blueskyLink } from "./bluesky.ts";
import type { articleText } from "./parse.ts";
import { checkedText, intake } from "./intake.ts";
import { need, Problem } from "./store.ts";
import { request } from "./net.ts";

type Page = ReturnType<typeof articleText>;
const xHosts = new Set([
  "x.com",
  "twitter.com",
  "fxtwitter.com",
  "fixupx.com",
  "vxtwitter.com",
]);
const youtubeHosts = new Set([
  "youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
]);

// Only public identifiers travel to the corresponding API. Drop share tokens.
export function socialLink(url: string, strict = true) {
  const u = new URL(url);
  const host = u.hostname.replace(/^(?:www|m|mobile)\./, "");
  if (host === "stackoverflow.com") {
    const id = /^\/(?:questions|q)\/([1-9]\d{0,9})(?:\/|$)/.exec(
      u.pathname,
    )?.[1];
    if (id)
      return {
        kind: "stackoverflow" as const,
        id,
        url: "https://stackoverflow.com/questions/" + id,
      };
  }
  if (host === "threads.com" || host === "threads.net") {
    const target = threadsLink(u);
    if (target) return target;
    if (!strict) return;
    throw new Problem("Threads の公開投稿の URL を指定してください", 422);
  }
  if (host === "bsky.app") {
    const target = blueskyLink(u.pathname);
    if (target) return target;
    if (!strict) return;
    throw new Problem("Bluesky の公開ポストの URL を指定してください", 422);
  }
  if (xHosts.has(host)) {
    const match =
      /^\/(?:(?:\w{1,32}|i\/web)\/)?status(?:es)?\/(\d{1,20})(?:\/(?:photo|video)\/\d+)?\/?$/.exec(
        u.pathname,
      );
    if (match)
      return {
        kind: "x" as const,
        id: match[1],
        url: "https://x.com/i/status/" + match[1],
      };
    if (!strict) return;
    throw new Problem(
      "X のポスト、または記事を公開したポストの URL を指定してください",
      422,
    );
  }
  if (host === "youtu.be" || youtubeHosts.has(host)) {
    const id =
      host === "youtu.be"
        ? u.pathname.slice(1).replace(/\/$/, "")
        : u.pathname === "/watch"
          ? u.searchParams.get("v")
          : /^\/(?:shorts|live|embed|v)\/([^/]+)\/?$/.exec(u.pathname)?.[1];
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
      if (!strict) return;
      throw new Problem("YouTube の動画の URL を指定してください", 422);
    }
    return {
      kind: "youtube" as const,
      id,
      url: "https://www.youtube.com/watch?v=" + id,
    };
  }
}

const recording = z.object({
  title: z.string().min(1).max(500),
  author: z.string().max(200),
  description: z.string().max(10000),
  language: z.string().max(80).default(""),
  automatic: z.boolean().default(false),
  cues: z
    .array(z.tuple([z.int().min(0).max(2147483647), z.string().max(16384)]))
    .max(50000),
});

// Time is metadata. Keep it out of quotes, highlights and translation prompts.
export function transcriptPage(id: string, input: unknown): Page {
  const { title, author, description, cues, language, automatic } =
    recording.parse(input);
  const {starts,paragraphs}=groupCues(cues);
  if (!starts.length)
    paragraphs.push(...description.split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean));
  return {title,author,paragraphs:checkedText(paragraphs),video:{starts,language,automatic},image:"https://i.ytimg.com/vi/"+id+"/hqdefault.jpg"};
}
export function groupCues(cues: [number,string][]) {
  const starts: number[] = [],
    paragraphs: string[] = [];
  let current = "",
    start = 0,
    last = 0;
  function flush() {
    if (!current) return;
    paragraphs.push(current);
    starts.push(Math.floor(start / 1000));
    current = "";
  }
  for (const [ms, raw] of cues) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const elapsed = ms - start;
    if (
      ms - last > 7000 ||
      (/[.!?。！？][”’」』"]?$/.test(current) &&
        (elapsed >= 18000 || current.length >= 220)) ||
      elapsed >= 45000 ||
      current.length + text.length > 800
    )
      flush();
    if (!current) start = ms;
    if (
      current &&
      !/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}、。！？]$/u.test(current) &&
      !/^[,.;!?、。！？]/.test(text)
    )
      current += " ";
    current += text;
    last = ms;
  }
  flush();
  return {starts,paragraphs};
}

let readers = 0;
export async function readVideo(id: string) {
  need(
    readers < 2,
    "ほかの動画の字幕を取得中です。しばらくしてからお試しください",
    429,
  );
  readers++;
  try {
    const { stdout } = await promisify(execFile)(
      process.env.YOMU_PYTHON || "python3",
      ["-IB", fileURLToPath(new URL("./youtube.py", import.meta.url)), id],
      {
        env: {
          PATH: process.env.PATH,
          LANG: "C.UTF-8",
          PYTHONIOENCODING: "utf-8",
        },
        timeout: 38000,
        killSignal: "SIGKILL",
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    return transcriptPage(id, JSON.parse(stdout));
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(
      "YouTube の動画情報または字幕を取得できませんでした。公開状態を確認してください",
      502,
    );
  } finally {
    readers--;
  }
}

const str = z.string().nullish();
const image = z.object({
  media_id: z.string(),
  media_info: z.object({ original_img_url: str }),
});
const story = z.object({
  title: str,
  cover_media: image.nullish(),
  media_entities: z.array(image).nullish(),
  content: z.object({
    blocks: z
      .array(
        z.object({
          text: z.string(),
          type: z.string(),
          entityRanges: z.array(z.object({ key: z.number() })).optional(),
        }),
      )
      .max(2000),
    entityMap: z
      .array(
        z.object({
          key: z.string(),
          value: z.object({
            type: z.string(),
            data: z.object({
              markdown: str,
              mediaItems: z.array(z.object({ mediaId: z.string() })).optional(),
            }),
          }),
        }),
      )
      .optional(),
  }),
});
const post = z.object({
  id: z.string(),
  text: str,
  author: z.object({ name: z.string(), screen_name: z.string() }),
  media: z
    .object({
      photos: z.array(z.object({ url: z.string(), altText: str })).nullish(),
      videos: z.array(z.object({ thumbnail_url: str })).nullish(),
    })
    .nullish(),
  quote: z
    .object({
      id: str,
      text: str,
      author: z.object({ name: str, screen_name: z.string() }),
    })
    .nullish(),
  article: story.nullish(),
});

export async function readPost(
  id: string,
  fetch: typeof request = request,
): Promise<Page> {
  const origin = "https://api.fxtwitter.com";
  need(/^\d{1,20}$/.test(id));
  // Fixed public API, no redirects or arbitrary page requests.
  const response = await fetch(origin + "/2/status/" + id, {
    Accept: "application/json",
  });
  const missing =
    "X のポストを取得できません。公開状態と URL を確認してください";
  need(response.status === 200, missing, 422);
  let data;
  try {
    data = post.parse(JSON.parse(response.bytes.toString()).status);
  } catch {
    throw new Problem(missing, 422);
  }
  need(data.id === id, missing, 422);
  const { author, article, media, quote } = data;
  const by = author.name + " (@" + author.screen_name + ")";
  const paragraphs: string[] = [],
    inserts: NonNullable<Article["inserts"]> = [];
  const headings: NonNullable<Article["headings"]> = {},
    codeBlocks: Record<string, string> = {};
  const seen = new Set<string>();
  function photo(url?: string | null, label?: string | null) {
    if (
      !url ||
      !/^https:\/\/pbs\.twimg\.com\//.test(url) ||
      url.length > 2048 ||
      seen.has(url) ||
      seen.size >= 80
    )
      return;
    seen.add(url);
    inserts.push({
      kind: "photo",
      url,
      label: label?.slice(0, 500) ?? "",
      caption: "",
      before: paragraphs.length,
    });
  }
  if (article) {
    photo(article.cover_media?.media_info.original_img_url);
    const images = new Map(
      article.media_entities?.map((m) => [
        m.media_id,
        m.media_info.original_img_url,
      ]),
    );
    const entities = new Map(
      article.content.entityMap?.map((e) => [e.key, e.value]),
    );
    let counter = 0,
      bytes = 0;
    for (const block of article.content.blocks) {
      let text = block.text.trim();
      if (block.type === "atomic") {
        const value = entities.get(String(block.entityRanges?.[0]?.key));
        for (const m of value?.data.mediaItems ?? [])
          photo(images.get(m.mediaId));
        text = value?.data.markdown?.trim() || text;
      }
      if (!text) continue;
      bytes += Buffer.byteLength(text);
      need(bytes <= intake.articleBytes, "記事の本文が長すぎます", 413);
      const rank = (
        [
          "",
          "header-one",
          "header-two",
          "header-three",
          "header-four",
          "header-five",
          "header-six",
        ] as const
      ).findIndex((t) => block.type === t);
      if (rank > 0) headings[paragraphs.length] = rank as 1 | 2 | 3 | 4 | 5 | 6;
      const code = /^\x60{3}([\w+-]*)\s*\n([\s\S]*?)\n\x60{3}$/.exec(text);
      if (code || block.type === "code-block") {
        codeBlocks[paragraphs.length] = code?.[1] ?? "";
        text = code?.[2] ?? text;
      }
      if (block.type === "unordered-list-item") text = "• " + text;
      if (block.type === "ordered-list-item") text = ++counter + ". " + text;
      else counter = 0;
      paragraphs.push(text);
    }
  } else {
    paragraphs.push(
      ...(data.text ?? "")
        .split(/\n\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    for (const m of media?.photos ?? []) photo(m.url, m.altText);
    for (const m of media?.videos ?? []) photo(m.thumbnail_url);
  }
  let quotedPost: Article["quotedPost"];
  const body = quote?.text?.trim();
  if (quote && body) {
    const handle = quote.author.screen_name.trim().slice(0, 32);
    quotedPost = {
      paragraph: paragraphs.length,
      name: quote.author.name?.trim().slice(0, 100) ?? "",
      handle,
      id:
        quote.id && /^\d{1,20}$/.test(quote.id) && quote.id !== id
          ? quote.id
          : undefined,
    };
    paragraphs.push(body);
  }
  need(paragraphs.length || inserts.length, missing, 422);
  return {
    title: (article?.title || by).slice(0, 500),
    author: by.slice(0, 200),
    paragraphs: checkedText(paragraphs),
    quotedPost,
    image: seen.values().next().value,
    inserts: inserts.length ? inserts : undefined,
    headings: Object.keys(headings).length ? headings : undefined,
    codeBlocks: Object.keys(codeBlocks).length ? codeBlocks : undefined,
  };
}
