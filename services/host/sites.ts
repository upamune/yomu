import { selectAll, selectOne } from "css-select";
import { Element, Text, type ChildNode, type ParentNode } from "domhandler";
import { removeElement, textContent } from "domutils";

interface Layout {
  root: string;
  title?: string;
  author?: string;
  omit?: string;
  answer?: string;
  external?: string;
}

function layout({ hostname, pathname, searchParams }: URL): Layout | undefined {
  const host = hostname.replace(/^www\./, "");
  switch (host) {
    case "github.com":
      if (/^\/[^/]+\/[^/]+\/(issues|pull)\/\d+\/?$/.test(pathname))
        return {
          root: '[data-testid="issue-body"] .markdown-body, .js-issue-body .comment-body, .js-discussion .js-comment-body, .js-issue-body .markdown-body',
          title:
            'h1 .js-issue-title, h1 [data-testid="issue-title"], h1.markdown-title',
        };
      if (/^\/[^/]+\/[^/]+\/releases\/tag\//.test(pathname))
        return {
          root: ".markdown-body",
          title: ".release-header h1, .release-header a",
        };
      if (/^\/[^/]+\/[^/]+\/?$/.test(pathname))
        return {
          root: "#readme article, article.markdown-body",
          title: "article.markdown-body h1",
        };
      break;
    case "news.ycombinator.com":
      if (pathname === "/item" && /^\d+$/.test(searchParams.get("id") ?? ""))
        return {
          root: ".fatitem .toptext, .fatitem .commtext, .fatitem .comment",
          external: ".fatitem .titleline a",
          title: ".fatitem .titleline a",
          author: ".fatitem .hnuser",
          omit: ".reply",
        };
      break;
    case "old.reddit.com":
    case "reddit.com":
      if (/^\/(?:r\/[^/]+\/)?comments\//.test(pathname))
        return {
          root: 'shreddit-post [slot="text-body"], shreddit-post [id$="-post-rtjson-content"], .thing.link .usertext-body',
          title: "shreddit-post h1, .thing.link a.title",
        };
      break;
    case "stackoverflow.com":
      if (/^\/questions\/\d+/.test(pathname))
        return {
          root: "#question .js-post-body",
          answer: ".accepted-answer .js-post-body",
          title: "#question-header h1",
          author: "#question .post-signature.owner .user-details a",
        };
      break;
    case "zenn.dev":
      if (/^\/[^/]+\/(?:articles|books)\//.test(pathname))
        return { root: ".znc, .zenn-markdown", title: "h1" };
      break;
    case "qiita.com":
      if (/^\/[^/]+\/items\//.test(pathname))
        return {
          root: "#personal-public-article-body, .it-MdContent",
          title: "h1",
        };
      break;
    case "note.com":
      if (/^\/[^/]+\/n\//.test(pathname))
        return {
          root: ".note-common-styles__textnote-body, .o-noteContentText",
          title: "h1",
        };
      break;
    case "dev.to":
      return {
        root: "#article-body, .crayons-article__body",
        title: "article h1",
      };
    case "arxiv.org":
      if (pathname.startsWith("/abs/"))
        return {
          root: "blockquote.abstract",
          title: "h1.title",
          author: ".authors",
          omit: ".descriptor",
        };
      break;
  }
  if (/(^|\.)wikipedia\.org$/.test(host) && pathname.startsWith("/wiki/"))
    return {
      root: ".mw-parser-output",
      title: "#firstHeading",
      omit: ".mw-editsection, .infobox, .navbox, .reflist, .reference, .mw-references-wrap, .metadata, .sidebar, .toc, .noprint",
    };
  if (host.endsWith(".theletter.jp") && pathname.startsWith("/posts/"))
    return {
      root: ".web-post",
      title: "main h1",
      omit: ".gtm-paywall-imp",
    };
  if (host.endsWith(".substack.com") && pathname.startsWith("/p/"))
    return {
      root: ".body.markup",
      title: "h1.post-title",
      omit: ".subscription-widget-wrap, .subscribe-widget, .button-wrapper",
    };
  if (/(^|\.)medium\.com$/.test(host))
    return { root: "article .meteredContent", title: "article h1" };
  if (
    /(^|\.)(?:hatenablog\.(?:com|jp)|hateblo\.jp|hatenadiary\.(?:com|jp))$/.test(
      host,
    ) &&
    pathname.startsWith("/entry/")
  )
    return {
      root: "article .entry-content",
      title: ".entry-title",
      author: ".entry-author",
    };
}

// Work on publisher-defined content boundaries before generic scoring. Never
// infer a boundary solely from a URL, including for partial feed fragments.
export function siteBody(doc: ParentNode, url: string) {
  if (!URL.canParse(url)) return;
  const rule = layout(new URL(url));
  if (!rule) return;
  let root = selectOne<ChildNode, Element>(rule.root, doc.children);
  if ((!root || !textContent(root).trim()) && rule.external) {
    const href = selectOne<ChildNode, Element>(rule.external, doc.children)
      ?.attribs.href;
    if (href && /^https?:\/\//.test(href) && href.length <= 2048)
      root = new Element("p", {}, [new Text(href)]);
  }
  if (!root || !textContent(root).trim()) return;
  const label = (selector?: string) => {
    const el =
      selector && selectOne<ChildNode, Element>(selector, doc.children);
    if (!el) return;
    for (const n of selectAll(".descriptor, .mw-editsection", el.children))
      removeElement(n);
    return textContent(el).replace(/\s+/g, " ").trim() || undefined;
  };
  const title = label(rule.title);
  const author = label(rule.author)?.slice(0, 200);
  if (rule.omit)
    for (const n of selectAll(rule.omit, root.children)) removeElement(n);
  const parts = [root];
  if (rule.answer) {
    const answer = selectOne<ChildNode, Element>(rule.answer, doc.children);
    if (answer && textContent(answer).trim())
      parts.push(new Element("h2", {}, [new Text("承認済みの回答")]), answer);
  }
  return { parts, title, author };
}
