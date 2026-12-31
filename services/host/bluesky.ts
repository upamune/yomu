import { z } from "zod";
import { request } from "./net.ts";
import { need, Problem } from "./store.ts";
import { checkedText } from "./intake.ts";
import type { Article } from "../../packages/contracts/api.ts";
import type { articleText } from "./parse.ts";
type Page = ReturnType<typeof articleText>;

const didPattern = /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253})$/;
const handlePattern =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
const recordKey = /^[a-zA-Z0-9_-]{1,80}$/;

export function blueskyLink(pathname: string) {
  const match = /^\/profile\/([^/]+)\/post\/([^/]+)\/?$/.exec(pathname);
  const actor = match?.[1].toLowerCase();
  if (
    match &&
    actor &&
    actor.length <= 253 &&
    (didPattern.test(actor) || handlePattern.test(actor)) &&
    recordKey.test(match[2])
  ) {
    const id = actor + "/post/" + match[2];
    return {
      kind: "bluesky" as const,
      id,
      url: "https://bsky.app/profile/" + id,
    };
  }
}
const bskyAuthor = z.object({
  handle: z.string().min(1).max(253),
  displayName: z.string().nullish(),
});
const bskyQuote = z.object({
  uri: z.string(),
  author: bskyAuthor,
  value: z.object({ text: z.string() }),
});
const bskyEmbed = z.object({
  images: z
    .array(z.object({ fullsize: z.string(), alt: z.string().optional() }))
    .optional(),
  external: z.object({ uri: z.string(), title: z.string() }).optional(),
});
const bskyRecord = z.object({
  uri: z.string(),
  author: bskyAuthor,
  record: z.object({ text: z.string() }),
  embed: z
    .object({ record: z.unknown().optional(), media: z.unknown().optional() })
    .passthrough()
    .optional(),
});
const bskyMissing =
  "Bluesky のポストを取得できません。公開状態と URL を確認してください";
export async function readBluesky(
  id: string,
  fetch: typeof request = request,
): Promise<Page> {
  const [actor, key] = id.split("/post/");
  need(
    actor.length <= 253 &&
      (handlePattern.test(actor) || didPattern.test(actor)) &&
      key &&
      recordKey.test(key) &&
      id === actor + "/post/" + key,
  );
  async function api(method: string, params: Record<string, string>) {
    const r = await fetch(
      "https://public.api.bsky.app/xrpc/" +
        method +
        "?" +
        new URLSearchParams(params),
      { Accept: "application/json" },
    );
    need(r.status === 200, bskyMissing, 422);
    try {
      return JSON.parse(r.bytes.toString());
    } catch {
      throw new Problem(bskyMissing, 422);
    }
  }
  const did = didPattern.test(actor)
    ? actor
    : (await api("com.atproto.identity.resolveHandle", { handle: actor }))?.did;
  need(typeof did === "string" && didPattern.test(did), bskyMissing, 422);
  const uri = `at://${did}/app.bsky.feed.post/${key}`;
  const result = bskyRecord.safeParse(
    (await api("app.bsky.feed.getPosts", { uris: uri }))?.posts?.[0],
  );
  if (!result.success || result.data.uri !== uri)
    throw new Problem(bskyMissing, 422);
  const { author, record, embed } = result.data;
  const by = author.displayName?.trim()
    ? `${author.displayName.trim()} (@${author.handle})`
    : "@" + author.handle;
  const paragraphs = record.text
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const media = bskyEmbed.safeParse(embed?.media ?? embed).data;
  const inserts: NonNullable<Article["inserts"]> = [];
  for (const image of media?.images?.slice(0, 4) ?? []) {
    if (
      /^https:\/\/cdn\.bsky\.app\//.test(image.fullsize) &&
      image.fullsize.length <= 2048
    )
      inserts.push({
        kind: "photo",
        before: paragraphs.length,
        url: image.fullsize,
        label: image.alt?.slice(0, 500) ?? "",
        caption: "",
      });
  }
  const link = media?.external;
  if (
    link &&
    /^https?:\/\//.test(link.uri) &&
    link.uri.length <= 2048 &&
    !record.text.includes(link.uri)
  )
    paragraphs.push(
      [link.title.slice(0, 500), link.uri].filter(Boolean).join("\n"),
    );
  const wrapped = z
    .object({ record: z.unknown() })
    .safeParse(embed?.record).data;
  const quote = bskyQuote.safeParse(wrapped?.record ?? embed?.record).data;
  let quotedPost: Page["quotedPost"];
  if (quote && quote.uri !== uri && quote.value.text.trim()) {
    const split = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(
      quote.uri,
    );
    quotedPost = {
      paragraph: paragraphs.length,
      name: quote.author.displayName?.slice(0, 100) ?? "",
      handle: quote.author.handle,
      id:
        split && didPattern.test(split[1]) && recordKey.test(split[2])
          ? split[1] + "/post/" + split[2]
          : undefined,
    };
    paragraphs.push(quote.value.text.trim());
  }
  need(paragraphs.length || inserts.length, bskyMissing, 422);
  return {
    title: by.slice(0, 500),
    author: by.slice(0, 200),
    paragraphs: checkedText(paragraphs),
    quotedPost,
    inserts: inserts.length ? inserts : undefined,
    image: inserts.find((item) => item.kind === "photo")?.url,
  };
}
