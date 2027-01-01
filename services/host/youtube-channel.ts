import { parseHTML } from "linkedom";
import { decode, type fetchSite, type request, validateURL } from "./net.ts";
import { socialLink } from "./social.ts";
import { need } from "./store.ts";

const origin = "https://www.youtube.com";
const channel = origin + "/channel/";
const feed = origin + "/feeds/videos.xml?channel_id=";
const hosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
]);
const validId = /^UC[\w-]{22}$/;
const missing = "YouTube チャンネルの URL を指定してください";

function channelId(u: URL) {
  if (!hosts.has(u.hostname) || u.username || u.password || u.port) return;
  const id =
    /^\/channel\/([^/]+)(?:\/|$)/.exec(u.pathname)?.[1] ??
    (/^\/(xml\/)?feeds\/videos\.xml$/.test(u.pathname)
      ? u.searchParams.get("channel_id")
      : undefined);
  return id && validId.test(id) ? id : undefined;
}

// A public channel page is the stable source identity. Construct the official
// Atom endpoint from the public ID only, never from an arbitrary feed href.
export function youtubeFeed(url: string) {
  if (!url.startsWith(channel)) return;
  const id = url.slice(channel.length);
  if (validId.test(id)) return feed + id;
}

export async function resolveChannel(
  input: URL,
  fetch: typeof fetchSite,
  api: typeof request,
) {
  let u = input;
  if (!hosts.has(u.hostname) && u.hostname !== "youtu.be") return;
  const video = socialLink(u.href, false);
  if (video?.kind === "youtube") {
    const reply = await api(
      origin + "/oembed?format=json&url=" + encodeURIComponent(video.url),
    );
    need(reply.status === 200, missing, 422);
    const author = JSON.parse(decode(reply)).author_url;
    need(typeof author === "string", missing, 422);
    u = validateURL(author);
    need(hosts.has(u.hostname), missing, 422);
  } else if (!hosts.has(u.hostname)) return;
  const id = channelId(u);
  if (id) return channel + id;
  // Normalize mobile links, shared tabs and legacy vanity paths to the channel home.
  const path =
    /^\/((?:c|user)\/[^/]+|@[^/]+|[\w.-]+)(?:\/(?:videos|featured|streams|shorts|playlists|community|about|podcasts|live))?\/?$/.exec(
      u.pathname,
    )?.[1];
  need(
    path &&
      !/^(?:watch|playlist|feed|shorts|results|live|user|channel|c)$/.test(
        path,
      ),
    missing,
    422,
  );
  const res = await fetch(origin + "/" + path, { origin });
  need(res.status === 200, missing, 422);
  const { document } = parseHTML(decode(res));
  for (const node of document.querySelectorAll(
    'link[rel="canonical"],link[rel="alternate"]',
  )) {
    const href = node.getAttribute("href");
    const link = href && URL.parse(href, origin);
    const found = link && channelId(link);
    if (found) return channel + found;
  }
  const meta = document
    .querySelector('meta[itemprop="channelId"]')
    ?.getAttribute("content");
  need(meta && validId.test(meta), missing, 422);
  return channel + meta;
}
