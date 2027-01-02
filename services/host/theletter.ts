import { parseHTML } from "linkedom";
import { link, type Feed } from "./parse.ts";
import { need } from "./store.ts";

export const latestPosts = "posts?sort=latest";
const post = /^\/posts\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/?$/i;

// The home page mixes pinned, popular and recent posts. Keep a single public
// subscription URL even when the user starts with a post or the archive.
export function theLetterHome(u: URL) {
  if (
    !/^[a-z0-9][a-z0-9-]*\.theletter\.jp$/.test(u.hostname) ||
    !(/^\/(?:posts\/?)?$/.test(u.pathname) || post.test(u.pathname)) ||
    [...u.searchParams].some(
      ([key, value]) =>
        !key.startsWith("utm_") &&
        !(key === "sort" && ["latest", "popular"].includes(value)),
    )
  )
    return;
  return "https://" + u.hostname + "/";
}

function text(node: Element | null) {
  return node?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

export function theLetterFeed(raw: string, url: string): Feed | undefined {
  if (!url.endsWith(latestPosts)) return;
  const home = theLetterHome(new URL(url));
  if (!home || url !== home + latestPosts) return;
  const { document } = parseHTML(raw);
  const title = text(document.querySelector("title")).replace(
    /の記事一覧$/,
    "",
  );
  const items: Feed["items"] = [];
  const seen = new Set<string>();
  for (const card of document.querySelectorAll("a[href]")) {
    const target = URL.parse(card.getAttribute("href") ?? "", home);
    if (
      !target ||
      target.origin + "/" !== home ||
      target.username ||
      target.password ||
      !post.test(target.pathname)
    )
      continue;
    const url = target.origin + target.pathname.replace(/\/$/, "");
    if (seen.has(url)) continue;
    const headline = text(
      card.querySelector('h2, h3, [class^="heading-"], [class*=" heading-"]'),
    );
    const time = card.querySelector("time");
    const day = time?.getAttribute("datetime") || text(time);
    const published = Date.parse(
      /^\d{4}[.-]\d\d[.-]\d\d$/.test(day)
        ? day.replaceAll(".", "-") + "T00:00:00+09:00"
        : day,
    );
    if (!headline || !Number.isFinite(published)) continue;
    seen.add(url);
    const summary = text(card.querySelector(".body-md-narrow")).slice(0, 500);
    items.push({
      guid: "",
      title: headline.slice(0, 500),
      url,
      published,
      image:
        link(card.querySelector("img")?.getAttribute("src") ?? "", home) ||
        undefined,
      paragraphs: summary ? [summary] : [],
      tags: [],
    });
    if (items.length === 30) break;
  }
  need(items.length, "theLetter の新着記事が見つかりませんでした", 409);
  return { title: title || new URL(home).hostname, items };
}
