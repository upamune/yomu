// Derive only published RSS routes. A short /p/<id> link has no publisher.
const story = /^(?:[^/]+-)?([a-f0-9]{10,12})$/i;
const reserved =
  /^(?:p|m|me|tag|feed|search|about|topics|lists|membership|settings|login|signin|plans|help|policy|miro|cdn-images-\d+)$/i;

export function mediumSource(u: URL) {
  if (
    !/^https?:$/.test(u.protocol) ||
    u.port ||
    u.username ||
    u.password ||
    !/^(?:[a-z0-9][a-z0-9-]*\.)?medium\.com$/.test(u.hostname) ||
    [...u.searchParams.keys()].some(
      (k) => k !== "source" && !k.startsWith("utm_"),
    )
  )
    return;
  const parts = u.pathname.slice(1).replace(/\/$/, "").split("/");
  const host = u.hostname.replace(/^www\./, "");
  if (host !== "medium.com") {
    if (reserved.test(host.split(".")[0]) || parts.length !== 1) return;
    const feed = "https://" + host + "/feed";
    if (!parts[0] || parts[0] === "feed") return { feed };
    const id = story.exec(parts[0])?.[1];
    return id ? { feed, id } : undefined;
  }
  const explicit = parts[0] === "feed";
  if (explicit) parts.shift();
  const [publisher, slug] = parts;
  if (!publisher || parts.length > 2 || (explicit && slug)) return;
  if (!/^(?:@[\w.-]+|[\w-]+)$/.test(publisher) || reserved.test(publisher))
    return;
  const feed = "https://medium.com/feed/" + publisher;
  if (!slug || slug === "feed") return { feed };
  const id = story.exec(slug)?.[1];
  return id ? { feed, id } : undefined;
}

// A shared link and an RSS item carry different source labels for the same post.
export function mediumPermalink(raw: string) {
  if (!raw.includes("medium.com/")) return raw;
  const u = URL.parse(raw);
  if (!u || !mediumSource(u)?.id) return raw;
  return u.origin + u.pathname.replace(/\/$/, "");
}

export function samePermalink(left: string, right: string) {
  return left === right || mediumPermalink(left) === mediumPermalink(right);
}
