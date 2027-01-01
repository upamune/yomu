import { z } from "zod";
import { checkedText } from "./intake.ts";
import type { Reader } from "./reader.ts";
import { request } from "./net.ts";
import type { articleText } from "./parse.ts";
import { need, Problem } from "./store.ts";

const origin = "https://www.threads.com";
const api = "https://api.microlink.io/?";
const unavailable =
  "Threads の公開投稿を取得できません。公開状態と URL を確認してください";

export function threadsLink(u: URL) {
  if (
    !/^(?:www\.|m\.)?threads\.(?:com|net)$/.test(u.hostname) ||
    !/^https?:$/.test(u.protocol) ||
    u.username ||
    u.password ||
    u.port
  )
    return;
  const match =
    /^\/(share|t|@([a-zA-Z0-9_.]{1,30})\/post)\/([A-Za-z0-9_-]{1,32})\/?$/.exec(
      u.pathname,
    );
  if (!match) return;
  const [, route, handle, id] = match;
  const path = handle ? "@" + handle.toLowerCase() + "/post" : route;
  return {
    kind: "threads" as const,
    url: origin + "/" + path + "/" + id,
    id,
    share: route === "share",
    handle: handle?.toLowerCase(),
  };
}

function imageUrl(url: string) {
  return api + new URLSearchParams({ url, embed: "image.url" });
}

// The media route also serves arbitrary feed images. Only our exact, fixed
// preview API call for a public permalink can use the API transport.
export function isThreadsImage(src: string) {
  if (!src.startsWith(api)) return false;
  const url = new URL(src).searchParams.get("url");
  if (!url || !URL.canParse(url)) return false;
  const post = threadsLink(new URL(url));
  return !!post?.handle && src === imageUrl(post.url);
}

const preview = z.object({
  status: z.literal("success"),
  data: z.object({
    publisher: z.literal("Threads"),
    url: z.url(),
    title: z.string().max(500),
    description: z.string().nullish(),
    image: z.object({ url: z.string() }).nullish(),
  }),
});

export async function readThreads(
  target: NonNullable<ReturnType<typeof threadsLink>>,
  fetch: typeof request = request,
  reader?: Reader,
): Promise<{ final: string; item: ReturnType<typeof articleText> }> {
  const reply = await fetch(api + new URLSearchParams({ url: target.url }), {
    Accept: "application/json",
  }).catch(() => undefined);
  if (reader && (!reply || reply.status === 429 || reply.status >= 500)) {
    const result = await reader(target.url);
    const meta = result?.metadata;
    if (meta && result?.finalUrl) {
      // Render the post itself. Reader Markdown also contains profile photos,
      // reaction counts and the sign-in prompt.
      return postFromPreview(target, {
        status: "success",
        data: {
          publisher: meta["og:site_name"],
          url: result.finalUrl,
          title: meta["og:title"],
          description: meta["og:description"],
          image: meta["og:image"] ? { url: meta["og:image"] } : null,
        },
      });
    }
  }
  if (!reply) throw new Problem(unavailable, 502);
  if (reply.status === 429)
    throw new Problem(
      "Threads の取得上限に達しました。時間をおいてお試しください",
      429,
    );
  need(reply.status === 200, unavailable, 422);
  let json: unknown;
  try {
    json = JSON.parse(reply.bytes.toString());
  } catch {
    throw new Problem(unavailable, 422);
  }
  return postFromPreview(target, json);
}
function postFromPreview(
  target: NonNullable<ReturnType<typeof threadsLink>>,
  json: unknown,
): { final: string; item: ReturnType<typeof articleText> } {
  const result = preview.safeParse(json);
  if (!result.success) throw new Problem(unavailable, 422);
  const { data } = result.data;
  const post = need(threadsLink(new URL(data.url)), unavailable, 422);
  need(
    post.handle &&
      (target.share || post.id === target.id) &&
      (!target.handle || target.handle === post.handle),
    unavailable,
    422,
  );

  const by = data.title.replace(/\s+on Threads$/i, "").trim();
  const author = by.toLowerCase().includes("@" + post.handle)
    ? by
    : "@" + post.handle;
  const paragraphs = checkedText(
    (data.description ?? "")
      .split(/\n\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  // Keep expiring CDN signatures out of saved articles and sync payloads.
  const image =
    data.image &&
    /^https:\/\/(?:[a-z0-9-]+\.)+(?:cdninstagram\.com|fbcdn\.net)\//i.test(
      data.image.url,
    )
      ? imageUrl(post.url)
      : undefined;
  need(paragraphs.length || image, unavailable, 422);
  return {
    final: post.url,
    item: {
      title: author,
      author: author.slice(0, 200),
      paragraphs,
      image,
      inserts: image
        ? [
            {
              kind: "photo",
              before: paragraphs.length,
              url: image,
              label: "",
              caption: "",
            },
          ]
        : undefined,
    },
  };
}
