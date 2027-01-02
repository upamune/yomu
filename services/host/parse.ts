import { youtubeFeed } from "./youtube-channel.ts";
import { mediumPermalink } from "./medium.ts";
import { siteBody } from "./sites.ts";
import { episodeOf, transcriptLink } from "./podcast.ts";
import type { Article } from "../../packages/contracts/api.ts";
import { intake, checkedText, checkBatch } from "./intake.ts";
import { parse, serialize } from "parse5";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { adapter } from "parse5-htmlparser2-tree-adapter";
import {
  Text,
  isText,
  isTag,
  type ChildNode,
  type Element as Tag,
  type ParentNode,
} from "domhandler";
import { findAll, findOne, removeElement, textContent } from "domutils";
import { SaxesParser } from "saxes";
import { z } from "zod";
import { engine } from "./engine.ts";
import { need, Problem } from "./store.ts";
export interface Entry {
  partial?: boolean;
  guid: string;
  url: string;
  title: string;
  paragraphs: string[];
  quotedPost?: Article["quotedPost"];
  video?: Article["video"];
  episode?: Article["episode"];
  inserts?: Article["inserts"];
  headings?: Article["headings"];
  codeBlocks?: Article["codeBlocks"];
  syntax?: Article["syntax"];
  published: number;
  tags: string[];
  image?: string;
  attachments?: string[];
  author?: string;
}
export interface Feed {
  title: string;
  items: Entry[];
  icon?: string;
}
export interface Link {
  url: string;
  title: string;
  path: string[];
  published: number;
  image?: string;
}
export function link(s: string | undefined, base: string) {
  if (!s) return "";
  try {
    const u = new URL(s, base);
    if (
      !["https:", "http:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.href.length > 2048
    )
      return "";
    for (const name of [...u.searchParams.keys()])
      if (/^(utm_.*|fbclid|gclid)$/i.test(name)) u.searchParams.delete(name);
    return u.href;
  } catch {
    return "";
  }
}
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
function first(root: ParentNode, name: string) {
  return findOne((node) => node.name === name, root.children);
}
function ancestor(node: Tag, names: string[]) {
  for (let p = node.parent; p && isTag(p); p = p.parent)
    if (names.includes(p.name)) return p;
}
function pageTitle(root: ParentNode) {
  return textContent(findAll((n) => n.name === "title", root.children));
}
const omit = new Set([
  "script",
  "style",
  "nav",
  "aside",
  "footer",
  "form",
  "iframe",
  "template",
  "noscript",
  "svg",
  "button",
  "select",
  "input",
  "textarea",
  "dialog",
  "canvas",
  "audio",
  "video",
]);
function furniture(name: string, attrs: Record<string, string>) {
  if (
    omit.has(name) ||
    Object.hasOwn(attrs, "hidden") ||
    attrs["aria-hidden"] === "true" ||
    /^(button|menu|menubar|navigation|toolbar|dialog|banner|contentinfo|complementary|search)$/i.test(
      attrs.role ?? "",
    ) ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(
      attrs.style ?? "",
    )
  )
    return true;
  if (
    ["pre", "code", "article", "main"].includes(name) ||
    attrs.itemprop === "articleBody"
  )
    return false;
  const labels = [attrs.id, attrs.class, attrs["data-testid"]].join(" ");
  if (
    name === "a" &&
    /(?:^|[\s_-])(?:btn|button|cta)(?:$|[\s_-])/i.test(labels)
  )
    return true;
  return (
    /(?:^|[\s_-])(?:byline|author(?:s|box|info)?|post-meta|breadcrumbs?|social-links|share(?:s|tools|buttons?)?|sharing|newsletter|subscribe|related(?:posts|articles)?|recommended|comments?|cookie-banner|pagination|post-footer|toc|toolbar|copy-button)(?:$|[\s_-])/i.test(
      labels,
    ) ||
    /^(?:author|breadcrumb)$/i.test(attrs.itemprop ?? "") ||
    attrs.rel === "author"
  );
}
function linkBar(n: Tag) {
  if (!["div", "p", "section"].includes(n.name)) return false;
  let links = 0;
  for (const child of n.children) {
    if (isTag(child) && child.name === "a") links++;
    else if (!isText(child) || /[^\s|·•・/›»]/.test(child.data)) return false;
  }
  return links > 1;
}

// A static gallery can use a link to the asset in place of an img.
function mediaLink(n: Tag) {
  if (n.name !== "p") return;
  const parts = n.children.filter((c) => !isText(c) || c.data.trim());
  const file = parts[0];
  if (!file || !isTag(file) || file.name !== "a") return;
  const image = /\.(avif|gif|jpe?g|png|webp)$/i;
  const path = (a: Tag) => (a.attribs.href ?? "").split(/[?#]/, 1)[0];
  if (parts.length === 1 && /\.(vtt|srt)$/i.test(path(file)))
    return { track: true } as const;
  const video = /\.(mp4|webm|mov)$/i.test(path(file));
  const poster = parts
    .slice(1)
    .find((c): c is Tag => isTag(c) && c.name === "a" && image.test(path(c)));
  if (!(video || image.test(path(file)) || (poster && linkBar(n)))) return;
  if (
    parts.length > 1 &&
    (!isText(parts[1]) ||
      !/^\s*[·•・]\s+/.test(parts[1].data) ||
      (parts.length > 2 && !linkBar(n)))
  )
    return;
  return {
    href: (poster ?? file).attribs.href,
    label: clean(textContent(file)),
    video: video || !!poster,
    still: !!poster,
    caption:
      parts.length === 2
        ? clean(textContent(parts[1])).replace(/^[·•・]\s*/, "")
        : "",
  };
}

function standaloneLabel(n: Tag) {
  return (
    ["a", "p", "span", "div", "strong"].includes(n.name) &&
    n.children.length === 1 &&
    isText(n.children[0]) &&
    /^(?:author|graphics by|written by|share this (?:article|post)|記事をシェア|この記事をシェア|シェアする|copy link|リンクをコピー)\s*[:：]?$/i.test(
      n.children[0].data.trim(),
    )
  );
}
function cleanArticle(root: ParentNode, code = false, depth = 0) {
  need(depth <= 256, "記事の階層が深すぎます", 413);
  // Walk backwards so a removed subtree is never examined again. Syntax
  // highlighters use names like "comment" on spans inside code.
  for (let i = root.children.length - 1; i >= 0; i--) {
    const n = root.children[i];
    if (!isTag(n)) continue;
    if (!code && headingLevel(n)) {
      // Heading IDs are usually slugs. Words like "share" in them can
      // mislead both furniture filtering and Readability's link scoring.
      delete n.attribs.id;
      for (const child of [...n.children]) {
        if (
          isTag(child) &&
          child.name === "a" &&
          child.attribs.href?.startsWith("#") &&
          /^[#¶§🔗]$/u.test(textContent(child).trim())
        )
          removeElement(child);
      }
    }
    if (!code && n.name === "aside" && n.attribs.role === "note")
      n.name = "blockquote";
    if (
      omit.has(n.name) ||
      (!code &&
        (furniture(n.name, n.attribs) ||
          (linkBar(n) && !mediaLink(n)) ||
          standaloneLabel(n)))
    )
      removeElement(n);
    else
      cleanArticle(n, code || n.name === "pre" || n.name === "code", depth + 1);
  }
}
function lines(raw: string, html = false) {
  const paragraphs: string[] = [];
  for (const [line] of raw.matchAll(/[^\n]+/gu)) {
    const value = html ? clean(line) : line;
    if (value) paragraphs.push(value);
    need(paragraphs.length <= intake.paragraphs, "記事の段落が多すぎます", 413);
  }
  return checkedText(paragraphs);
}
// Source wrapping is insignificant in HTML. Keep the actual block boundaries
// as translation and highlight anchors, including inside nested lists.
const blockTags = new Set([
  "br",
  "hr",
  "details",
  "p",
  "div",
  "li",
  "ul",
  "ol",
  "dt",
  "dd",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "section",
  "article",
  "figcaption",
  "tr",
  "pre",
]);
// Only copy short language identifiers explicitly supplied by the author.
function codeLanguage(...sources: (Record<string, string> | undefined)[]) {
  for (const attrs of sources) {
    if (!attrs) continue;
    const language =
      attrs["data-language"] ||
      attrs["data-lang"] ||
      /(?:^|\s)(?:language-|lang-|highlight-source-)(\S+)/i.exec(
        attrs.class ?? "",
      )?.[1];
    if (language && /^[a-z0-9][\w.+#-]{0,23}$/i.test(language)) return language;
  }
  return "";
}
function codeText(pre: Tag) {
  // Syntax highlighters wrap tokens in spans and sometimes use br for newlines.
  const pending = pre.children.slice().reverse();
  const text: string[] = [];
  while (pending.length) {
    const node = pending.pop()!;
    if (isText(node)) text.push(node.data);
    else if (isTag(node)) {
      if (node.name === "br") text.push("\n");
      for (let i = node.children.length - 1; i >= 0; i--)
        pending.push(node.children[i]);
    }
  }
  return text.join("").replace(/^\n|\n$/g, "");
}
function headingLevel(node: Tag) {
  const rank =
    /^h([1-6])$/.exec(node.name)?.[1] ??
    (node.attribs.role === "heading"
      ? (node.attribs["aria-level"] ?? "2")
      : undefined);
  if (rank && /^[1-6]$/.test(rank))
    return Number(rank) as 1 | 2 | 3 | 4 | 5 | 6;
}
// Preserve loose text and line breaks as well as paragraphs, without
// duplicating text when a list item contains its own paragraphs.
function disclosureLines(node: Tag, summary: Tag | null) {
  const out: string[] = [];
  function visit(n: ChildNode) {
    if (n === summary) return;
    if (isText(n)) out.push(n.data.replace(/\s+/g, " "));
    if (!isTag(n)) return;
    const block = blockTags.has(n.name);
    if (block) out.push("\n");
    for (const child of n.children) visit(child);
    if (block) out.push("\n");
  }
  for (const child of node.children) visit(child);
  return out.join("").split(/\n+/).map(clean).filter(Boolean);
}
function htmlParagraphs(roots: ChildNode[], base: string, title = "") {
  const inserts: NonNullable<Article["inserts"]> = [];
  let insertBytes = 0;
  let video = "";
  function add(item: (typeof inserts)[number]) {
    // Bound both inline image requests and optional text in the sync payload.
    if (inserts.length >= 128 || ("lines" in item && item.lines.length > 1000))
      return;
    const bytes = Buffer.byteLength(JSON.stringify(item));
    if (insertBytes + bytes > 128 * 1024) return;
    insertBytes += bytes;
    inserts.push(item);
  }
  const headings: NonNullable<Article["headings"]> = {};
  const codeBlocks: Record<string, string> = {};
  const paragraphs: string[] = [];
  const pending: (ChildNode | null)[] = roots.slice().reverse();
  let parts: string[] = [];
  function flush() {
    if (!parts.length) return;
    const value = clean(parts.join(""));
    parts = [];
    if (value) paragraphs.push(value);
  }
  while (pending.length) {
    const node = pending.pop();
    if (!node) flush();
    else if (isText(node)) parts.push(node.data);
    else if (isTag(node)) {
      const rank = headingLevel(node);
      const block = rank || blockTags.has(node.name);
      if (block) flush();
      const media = mediaLink(node);
      // A standalone subtitle download can sit between the still and its
      // transcript. It is not a text paragraph or a new video.
      if (media && "track" in media) continue;
      if (media?.video) video = media.label;
      else if (block && node.name !== "details") video = "";
      if (node.name === "details") {
        const summary = first(node, "summary");
        const label = summary ? clean(textContent(summary)).slice(0, 300) : "";
        const lines = disclosureLines(node, summary);
        const timed = lines.some((line) =>
          /^(?:\d{1,2}:)?\d{1,2}:\d{2}\b/.test(line),
        );
        const transcript =
          timed ||
          /\btranscript(?:ion|s)?\b|\bcaptions\b|字幕|文字起こし/i.test(label);
        const previous = inserts.at(-1);
        const title = transcript && video ? video : label;
        const captioned =
          transcript &&
          previous?.kind === "photo" &&
          previous.before === paragraphs.length &&
          (previous.caption || previous.label) === title;
        if (lines.length)
          add({
            kind: transcript ? "transcript" : "details",
            before: paragraphs.length,
            label: captioned ? "" : title.slice(0, 300),
            lines,
          });
        video = "";
      } else if (media?.video && !media.still) {
        continue;
      } else if (
        media ||
        node.name === "img" ||
        (node.name === "figure" &&
          findAll((n) => n.name === "img", node.children).length === 1 &&
          !first(node, "pre") &&
          !first(node, "p"))
      ) {
        const image = node.name === "img" ? node : first(node, "img");
        const attrs = image?.attribs;
        const src = link(
          media?.href ||
            attrs?.["data-src"] ||
            attrs?.["data-lazy-src"] ||
            attrs?.src,
          base,
        );
        const caption = first(node, "figcaption");
        if (src && attrs?.width !== "1" && attrs?.height !== "1")
          add({
            kind: "photo",
            before: paragraphs.length,
            url: src,
            label: clean(media?.label || attrs?.alt || "").slice(0, 500),
            caption: (
              media?.caption ||
              (caption && clean(textContent(caption))) ||
              ""
            ).slice(0, 1000),
          });
      } else if (rank) {
        const text = clean(codeText(node));
        // RSS often repeats the entry title in the first heading. Skip it
        // before assigning any paragraph offsets, not on the client.
        if (text && (paragraphs.length || text !== title)) {
          headings[paragraphs.length] = rank;
          paragraphs.push(text);
        }
      } else if (node.name === "pre") {
        const code = codeText(node);
        if (code.trim()) {
          const parent = node.parent;
          codeBlocks[paragraphs.length] = codeLanguage(
            first(node, "code")?.attribs,
            node.attribs,
            parent && isTag(parent) ? parent.attribs : undefined,
          );
          paragraphs.push(code);
        }
      } else {
        if (block) pending.push(null);
        if (node.name === "td" || node.name === "th") parts.push(" ");
        for (let i = node.children.length - 1; i >= 0; i--)
          pending.push(node.children[i]);
      }
    }
    need(paragraphs.length <= intake.paragraphs, "記事の段落が多すぎます", 413);
  }
  flush();
  return {
    paragraphs: checkedText(paragraphs),
    ...(inserts.length ? { inserts } : {}),
    ...(Object.keys(headings).length ? { headings } : {}),
    ...(Object.keys(codeBlocks).length ? { codeBlocks } : {}),
  };
}
// Feed fragments already have a publisher-selected boundary. Whole pages
// also need density/link scoring. Preserve small semantic posts, which a
// length-based reader can mistake for unrelated navigation.
function readable(body: ParentNode, page: boolean) {
  cleanArticle(body);
  const articles = findAll((n) => n.name === "article", body.children);
  const structured = findOne(
    (n) => n.attribs.itemprop === "articleBody",
    body.children,
  );
  const main = first(body, "main") ?? body;
  const root = articles.length === 1 ? articles[0] : (structured ?? main);
  if (!page && !articles.length && root === body && !first(body, "div"))
    return body;
  const nodes = findAll(() => true, root.children);
  need(nodes.length <= 30000, "記事の要素が多すぎます", 413);
  if (
    (!page || root !== body) &&
    articles.length <= 1 &&
    textContent(root).length < 500
  )
    return root;
  // Readability normalizes h1 to h2 and can strip syntax spans named
  // "comment". Carry ranks and literal source text through scoring.
  for (const n of nodes) {
    const rank = headingLevel(n);
    if (rank) {
      n.name = "h" + rank;
      n.attribs["data-yomu-rank"] = String(rank);
    } else if (n.name === "pre") {
      n.attribs["data-lang"] = codeLanguage(
        first(n, "code")?.attribs,
        n.attribs,
        n.parent && isTag(n.parent) ? n.parent.attribs : undefined,
      );
      n.children = [new Text(codeText(n))];
    }
  }
  try {
    const html = serialize(root, { treeAdapter: adapter });
    const { document } = parseHTML("<html><body>" + html + "</body></html>");
    const result = new Readability(document, {
      keepClasses: true,
      charThreshold: 160,
    }).parse();
    if (result?.content && result.textContent?.trim()) {
      const selected = parse(result.content, { treeAdapter: adapter });
      const article = first(selected, "body");
      if (article) {
        for (const n of findAll(
          (n) => /^h[1-6]$/.test(n.name),
          article.children,
        )) {
          const rank = n.attribs["data-yomu-rank"];
          if (/^[1-6]$/.test(rank)) n.name = "h" + rank;
        }
        cleanArticle(article);
        return article;
      }
    }
  } catch {
    // Unsupported markup can still contain a usable semantic article.
  }
  return root;
}
function siteContent(doc: ParentNode, url: string, fallback?: string) {
  const match = siteBody(doc, url);
  if (!match) return;
  const { parts, author } = match;
  const title = clean(match.title || fallback || pageTitle(doc));
  for (const root of parts) {
    cleanArticle(root);
    need(
      findAll(() => true, root.children).length <= 30000,
      "記事の要素が多すぎます",
      413,
    );
  }
  const body = htmlParagraphs(parts, url, title);
  if (body.paragraphs.length)
    return { title, ...body, ...(author && { author }) };
}

function content(raw: string, base: string, title?: string) {
  const doc = parse(raw, { treeAdapter: adapter });
  const site = siteContent(doc, base, title);
  if (site)
    return {
      ...site,
      image: site.inserts?.find((item) => item.kind === "photo")?.url,
    };
  const body = readable(first(doc, "body") ?? doc, false);
  if (!body.children.some(isTag))
    return { paragraphs: lines(textContent(body), true), image: undefined };
  const parsed = htmlParagraphs(body.children, base, title && clean(title));
  return {
    ...parsed,
    image: parsed.inserts?.find((item) => item.kind === "photo")?.url,
  };
}
// A reader response already has an article boundary. Reuse the same DOM
// cleanup and indexing as native articles, without a second density pass.
export function readerBody(html: string, url: string, title: string) {
  const doc = parse(html, { treeAdapter: adapter });
  const body = first(doc, "body") ?? doc;
  cleanArticle(body);
  need(
    findAll(() => true, body.children).length <= 30000,
    "記事の要素が多すぎます",
    413,
  );
  return htmlParagraphs(body.children, url, title);
}

export function articleText(
  raw: string,
  url: string,
): Pick<
  Entry,
  | "title"
  | "paragraphs"
  | "image"
  | "inserts"
  | "video"
  | "quotedPost"
  | "episode"
  | "author"
  | "headings"
  | "codeBlocks"
  | "syntax"
> {
  const doc = parse(raw, { treeAdapter: adapter });
  const meta = (property: string) =>
    findOne(
      (n) => n.name === "meta" && n.attribs.property === property,
      doc.children,
    )?.attribs.content;
  const site = siteContent(doc, url, meta("og:title"));
  if (site)
    return {
      ...site,
      image:
        link(meta("og:image"), url) ||
        site.inserts?.find((item) => item.kind === "photo")?.url,
    };
  const players = findAll((n) => n.name === "audio", doc.children);
  const audio = players.length === 1 ? players[0] : undefined;
  const src =
    meta("og:audio:secure_url") ||
    meta("og:audio") ||
    meta("og:audio:url") ||
    audio?.attribs.src ||
    (audio && first(audio, "source")?.attribs.src);
  const episode = episodeOf([{ url: link(src, url), type: "audio/*" }]);
  if (episode)
    episode.transcriptUrl = transcriptLink(
      url,
      findAll(
        (n) => n.name === "a" && !!n.attribs.href,
        (first(doc, "article") ?? doc).children,
      ).map((n) => n.attribs.href),
    );
  const root = readable(first(doc, "body") ?? doc, true);
  const heading = findOne((n) => headingLevel(n) === 1, root.children);
  const title = clean(
    (heading && textContent(heading)) || meta("og:title") || pageTitle(doc),
  );
  if (heading) removeElement(heading);
  const body = htmlParagraphs(root.children, url, title);
  if (episode && !body.paragraphs.length)
    body.paragraphs.push(title || "エピソード");
  return {
    title,
    ...body,
    ...(episode && { episode }),
    image: link(meta("og:image"), url) || undefined,
  };
}
type Element = {
  name: string;
  attrs: Record<string, string>;
  base: string;
  children: Element[];
  xhtml?: boolean;
  text: string;
};
function tree(raw: string, base: string, maxDepth = 128) {
  need(!/<!DOCTYPE|<!ENTITY/i.test(raw), "DTD は使えません");
  const tokens = engine(
    "xml",
    raw,
    z
      .array(
        z.object({
          name: z.string(),
          text: z.string(),
          end: z.boolean(),
          attrs: z.array(z.tuple([z.string(), z.string()])),
        }),
      )
      .max(100000),
  );
  // Strict namespace and entity validation supplements the bounded Blood tokenizer.
  new SaxesParser({ xmlns: true }).write(raw).close();
  const root: Element = { name: "", attrs: {}, base, children: [], text: "" };
  const stack = [root];
  for (const t of tokens) {
    const parent = need(stack.at(-1));
    if (t.end) {
      const current = need(stack.pop());
      const outer = need(stack.at(-1));
      // Atom XHTML is already a tree, unlike CDATA and escaped HTML.
      // Retain only structural markup for the same paragraph extractor.
      if (outer.xhtml) {
        const tag = current.name;
        if (
          omit.has(tag) ||
          (!stack.some((n) => n.name === "pre" || n.name === "code") &&
            furniture(tag, current.attrs))
        )
          continue;
        if (tag === "pre") {
          const language = codeLanguage(
            child(current, "code")?.attrs,
            current.attrs,
            outer.attrs,
          );
          outer.text += `<pre data-lang="${language}">${current.text}</pre>`;
          continue;
        }
        outer.text +=
          tag === "br" || tag === "hr"
            ? "<" + tag + ">"
            : blockTags.has(tag)
              ? "<" + tag + ">" + current.text + "</" + tag + ">"
              : current.text;
      } else {
        if (["p", "div", "li", "br"].includes(current.name))
          current.text += "\n";
        outer.text += current.text;
      }
    } else if (!t.name) {
      parent.text += parent.xhtml
        ? t.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
        : t.text;
    } else {
      need(stack.length <= maxDepth, "XML の階層が深すぎます", 413);
      const attrs = Object.fromEntries(t.attrs);
      const name = t.name.split(":").at(-1)!.toLowerCase();
      const el = {
        name,
        xhtml:
          parent.xhtml ||
          (attrs.type === "xhtml" &&
            (name === "content" || name === "summary")),
        attrs,
        base: link(attrs["xml:base"], parent.base) || parent.base,
        children: [],
        text: "",
      };
      parent.children.push(el);
      stack.push(el);
    }
  }
  return need(root.children[0]);
}
const child = (el: Element, key: string) =>
  el.children.find((x) => x.name === key);
const field = (el: Element, ...keys: string[]) =>
  keys.map((k) => child(el, k)?.text.trim()).find(Boolean) ?? "";
const date = (s: string) => Date.parse(s) || 0;
export function parseFeed(raw: string, base: string): Feed {
  if (raw.trimStart().startsWith("{")) {
    const input = JSON.parse(raw);
    if (Array.isArray(input?.items)) checkBatch(input.items.length);
    const f = z
      .object({
        version: z.string().startsWith("https://jsonfeed.org/version/"),
        title: z.string(),
        icon: z.string().optional(),
        items: z.array(
          z.object({
            id: z.string(),
            url: z.string().optional(),
            external_url: z.string().optional(),
            title: z.string().optional(),
            content_html: z.string().optional(),
            content_text: z.string().optional(),
            summary: z.string().optional(),
            date_published: z.string().optional(),
            tags: z.array(z.string()).optional(),
            image: z.string().optional(),
            attachments: z
              .array(
                z.object({
                  url: z.string(),
                  mime_type: z.string().optional(),
                  duration_in_seconds: z.number().optional(),
                }),
              )
              .optional(),
          }),
        ),
      })
      .parse(input);
    return {
      title: f.title,
      icon: link(f.icon, base) || undefined,
      items: f.items.map((a) => {
        const url = mediumPermalink(link(a.url || a.external_url, base));
        const c = a.content_html
          ? content(a.content_html, url || base, a.title)
          : undefined;
        const paragraphs =
          c?.paragraphs ?? lines(a.content_text || a.summary || "");
        return {
          guid: a.id,
          partial: !a.content_html && !a.content_text,
          url,
          title: a.title || paragraphs[0]?.slice(0, 100) || url,
          paragraphs,
          inserts: c?.inserts,
          headings: c?.headings,
          codeBlocks: c?.codeBlocks,
          published: date(a.date_published || ""),
          tags: a.tags || [],
          image: link(a.image, base) || c?.image,
          episode: episodeOf(
            a.attachments?.map((x) => ({
              url: link(x.url, base),
              type: x.mime_type,
              duration: x.duration_in_seconds,
            })) ?? [],
          ),
          attachments: a.attachments
            ?.map((x) => link(x.url, base))
            .filter(Boolean),
        };
      }),
    };
  }
  const root = tree(raw, base);
  const channel =
    root.name === "feed"
      ? root
      : need(child(root, "channel"), "フィードを認識できません");
  need(["feed", "rss", "rdf"].includes(root.name));
  let entries = (root.name === "rdf" ? root : channel).children.filter((x) =>
    ["item", "entry"].includes(x.name),
  );
  // Podcasts often publish their complete back catalogue, newest first.
  if (
    entries.length > intake.batch &&
    entries
      .slice(0, 5)
      .every((el) =>
        el.children.some(
          (x) =>
            (x.name === "enclosure" || x.attrs.rel === "enclosure") &&
            x.attrs.type?.startsWith("audio/"),
        ),
      )
  )
    entries = entries.slice(0, intake.batch);
  checkBatch(entries.length);
  return {
    title: clean(field(channel, "title")) || new URL(base).hostname,
    icon:
      link(
        field(channel, "icon", "logo") ||
          field(child(channel, "image") ?? root, "url"),
        base,
      ) || undefined,
    items: entries.map((el) => {
      const ref = el.children.find(
        (c) =>
          c.name === "link" && (!c.attrs.rel || c.attrs.rel === "alternate"),
      );
      const guid = field(el, "guid", "id") || el.attrs["rdf:about"] || "";
      const url = mediumPermalink(
        link(
          ref?.attrs.href ||
            ref?.text.trim() ||
            (/^https?:/.test(guid) ? guid : ""),
          ref?.base || el.base,
        ),
      );
      const enclosures = el.children
        .filter(
          (x) =>
            x.name === "enclosure" ||
            x.attrs.rel === "enclosure" ||
            (x.name === "content" && x.attrs.url),
        )
        .map((x) => ({
          url: link(x.attrs.url || x.attrs.href, x.base),
          type: x.attrs.type,
          duration: x.attrs.duration,
        }));
      const attachments = enclosures.map((x) => x.url).filter(Boolean);
      const extras = el.children
        .flatMap((x) => (x.name === "chapters" ? [x, ...x.children] : [x]))
        .filter(
          (x) =>
            x.name === "transcript" ||
            x.name === "chapters" ||
            x.name === "chapter",
        )
        .map((x) => ({
          name: x.name,
          ...x.attrs,
          url: link(x.attrs.url, x.base),
        }));
      const episode = episodeOf(enclosures, field(el, "duration"), extras);
      const html = field(el, "encoded", "content", "description", "summary");
      const title = clean(field(el, "title"));
      if (
        episode &&
        !episode.transcriptUrl &&
        url &&
        /transcript/i.test(html)
      ) {
        const doc = parse(html, { treeAdapter: adapter });
        episode.transcriptUrl = transcriptLink(
          url,
          findAll((n) => n.name === "a" && !!n.attribs.href, doc.children).map(
            (n) => n.attribs.href,
          ),
        );
      }
      const media = child(el, "group");
      const author = child(el, "author");
      const description = media && field(media, "description");
      const c =
        !html && description
          ? { paragraphs: lines(description, true), image: undefined }
          : content(html, url || el.base, title);
      if (episode && !c.paragraphs.length)
        c.paragraphs.push(title || "エピソード");
      const picture =
        el.children.find(
          (x) =>
            x.name === "thumbnail" ||
            x.attrs.type?.startsWith("image/") ||
            x.attrs.medium === "image",
        ) ??
        (media && child(media, "thumbnail"));
      return {
        guid: guid || (!url ? episode?.audio : undefined) || "",
        url,
        title: title || c.paragraphs[0]?.slice(0, 100) || url,
        ...c,
        partial: !field(el, "encoded", "content"),
        published: date(field(el, "published", "pubdate", "date", "updated")),
        author:
          (author && field(author, "name")) || field(el, "author", "creator"),
        attachments,
        episode,
        image:
          link(picture?.attrs.url || picture?.attrs.href, el.base) ||
          c.image ||
          (episode
            ? link(
                child(el, "image")?.attrs.href ||
                  child(channel, "image")?.attrs.href ||
                  field(child(channel, "image") ?? root, "url"),
                el.base,
              ) || undefined
            : undefined),
        tags: el.children
          .filter((x) => x.name === "category")
          .map((x) => clean(x.attrs.term || x.text))
          .filter(Boolean),
      };
    }),
  };
}
export function inspect(raw: string, base: string) {
  const doc = parse(raw, { treeAdapter: adapter });
  const title = clean(pageTitle(doc)) || new URL(base).hostname;
  const feeds = findAll(
    (n) =>
      n.name === "link" &&
      n.attribs.rel?.split(/\s+/).includes("alternate") &&
      /rss|atom|json|rdf|xml/i.test(n.attribs.type || ""),
    doc.children,
  )
    .map(({ attribs }) => ({
      url: link(attribs.href, base),
      title: attribs.title || title,
    }))
    .filter((x) => x.url);
  const seen = new Set<string>();
  const links: Link[] = [];
  function add(l: Link) {
    if (
      l.title &&
      l.url &&
      l.url !== base &&
      !seen.has(l.url) &&
      links.length < 500
    ) {
      seen.add(l.url);
      links.push(l);
    }
  }
  for (const n of findAll(
    (n) => n.name === "script" && n.attribs.type === "application/ld+json",
    doc.children,
  )) {
    try {
      const ld = JSON.parse(textContent(n));
      for (const item of ld.itemListElement || ld["@graph"] || []) {
        const a = item.item || item;
        if (
          typeof a.url === "string" &&
          typeof (a.headline || a.name) === "string"
        )
          add({
            url: link(a.url, base),
            title: a.headline || a.name,
            path: ["jsonld"],
            published: date(a.datePublished),
          });
      }
    } catch {
      /* Ignore incomplete structured data. */
    }
  }
  for (const node of findAll(
    (n) => n.name === "a" && Object.hasOwn(n.attribs, "href"),
    doc.children,
  )) {
    if (links.length === 500) break;
    const url = link(node.attribs.href, base);
    if (!url || seen.has(url) || url === base) continue;
    const path: string[] = [];
    for (
      let p: ParentNode | null = node;
      p && isTag(p) && path.length < 7;
      p = p.parent
    )
      path.unshift(p.name + "." + (p.attribs.class || "").split(/\s+/)[0]);
    const row = ancestor(node, ["article", "li", "tr", "section"]);
    add({
      url,
      title: clean(textContent(node) || node.attribs.title || ""),
      path,
      published: date((row && first(row, "time")?.attribs.datetime) || ""),
      image: link(row && first(row, "img")?.attribs.src, base) || undefined,
    });
  }
  return { title, feeds, links };
}
export type Extract = {
  pattern: string[];
  hosts: string[];
  count: number;
  examples: string[];
};
export function infer(links: Link[], examples: string[]): Extract {
  const selected = links.filter((l) => examples.includes(l.url));
  need(selected.length === 2, "異なる記事を二つ選んでください");
  const [a, b] = selected;
  need(a.path.length === b.path.length, "同じ一覧の記事を選んでください");
  const pattern = a.path.map((s, i) =>
    s === b.path[i]
      ? s
      : s.split(".")[0] === b.path[i].split(".")[0]
        ? s.split(".")[0] + ".*"
        : "*",
  );
  need(pattern.filter((s) => s !== "*").length >= Math.min(2, pattern.length));
  const rule = {
    pattern,
    hosts: [...new Set(selected.map((l) => new URL(l.url).hostname))],
    count: 0,
    examples,
  };
  rule.count = extract(links, rule).length;
  return rule;
}
export function extract(links: Link[], rule: Extract) {
  const rows = links.filter(
    (x) =>
      x.path.length === rule.pattern.length &&
      rule.pattern.every(
        (s, i) =>
          s === "*" ||
          s === x.path[i] ||
          (s.endsWith(".*") && x.path[i].startsWith(s.slice(0, -1))),
      ),
  );
  if (
    !rows.length ||
    rows.some((x) => !rule.hosts.includes(new URL(x.url).hostname)) ||
    (rule.count && rows.length > rule.count * 3)
  )
    throw new Problem("一覧の構造が変わりました。再設定してください", 409);
  return rows.map(({ url, title, published, image }) => ({
    guid: "",
    url,
    title,
    published,
    image,
    tags: [],
    paragraphs: [],
  }));
}
export function parseOPML(xml: string) {
  need(Buffer.byteLength(xml) <= intake.opmlBytes, "OPML は2 MiBまでです", 413);
  const root = tree(xml, "https://invalid.invalid", intake.opmlDepth + 3);
  need(root.name === "opml");
  const out = new Map<string, string[]>();
  let outlines = 0;
  const path: string[] = [];
  function walk(node: Element) {
    for (const c of node.children.filter((x) => x.name === "outline")) {
      need(++outlines <= intake.outlines, "OPML の項目が多すぎます", 413);
      const url = c.attrs.xmlUrl;
      if (url && /^https?:\/\//.test(url)) {
        const names = out.get(url) || [];
        const folder = path.join("/");
        need(folder.length <= 200);
        if (folder && !names.includes(folder)) names.push(folder);
        need(names.length <= 50);
        out.set(url, names);
        need(
          out.size <= intake.feeds,
          "一度に登録できる配信元は50件までです",
          413,
        );
      } else {
        need(
          path.length < intake.opmlDepth,
          "OPML のフォルダが深すぎます",
          413,
        );
        path.push(c.attrs.text || c.attrs.title || "未分類");
        need(path.join("/").length <= 200, "フォルダ名が長すぎます", 413);
        walk(c);
        path.pop();
      }
    }
  }
  walk(need(child(root, "body")));
  return out;
}
export function escapeXML(s: string) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
export function opml(
  sources: {
    title: string;
    url: string;
    folder: string;
    extraFolders?: string[];
  }[],
) {
  function branch(items: typeof sources, depth: number): string {
    const parts = new Map<string, typeof sources>();
    let xml = "";
    for (const item of items) {
      const name = item.folder.split("/")[depth];
      if (name) {
        const list = parts.get(name) || [];
        list.push(item);
        parts.set(name, list);
      } else
        xml +=
          '<outline type="rss" text="' +
          escapeXML(item.title) +
          '" xmlUrl="' +
          escapeXML(youtubeFeed(item.url) ?? item.url) +
          '"/>';
    }
    for (const [folder, children] of parts)
      xml +=
        '<outline text="' +
        escapeXML(folder) +
        '">' +
        branch(children, depth + 1) +
        "</outline>";
    return xml;
  }
  return (
    '<?xml version="1.0"?><opml version="2.0"><body>' +
    branch(
      sources.flatMap((s) =>
        [s.folder, ...(s.extraFolders ?? [])].map((folder) => ({
          ...s,
          folder,
        })),
      ),
      0,
    ) +
    "</body></opml>"
  );
}
