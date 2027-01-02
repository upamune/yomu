import { attachSelected, singleSource } from "./join-feed.ts";
import { theLetterFeed, theLetterHome, latestPosts } from "./theletter.ts";
import { mediumPermalink, mediumSource } from "./medium.ts";
import { resolveChannel, youtubeFeed } from "./youtube-channel.ts";
import { episodePage } from "./podcast.ts";
import { recognizeSpeech, speechCheckpoint } from "./speech.ts";
import { matchesRss, pendingRss, rssProvider } from "./auto-read.ts";
import { highlightCode } from "./syntax.ts";
import { applyPage, regenerate, refreshInput } from "./article-refresh.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  type Article,
  type Source,
  type FeedDiscovery,
} from "../../packages/contracts/api.ts";
import {
  canShareSource,
  jinaReader,
  readArticle,
  readMedium,
} from "./reader.ts";
import { endsInExcerpt } from "./intake.ts";
import { isThreadsImage, readThreads } from "./threads.ts";
import {
  decode,
  fetchSite,
  PageUnavailable,
  request,
  validateURL,
  type Reply,
} from "./net.ts";
import {
  type Extract,
  type Feed,
  articleText,
  extract,
  infer,
  inspect,
  parseFeed,
  link,
} from "./parse.ts";
import { digest, need, Problem, Store } from "./store.ts";
import { apply, ingest } from "./library.ts";
import { rules } from "./engine.ts";
import type { Captures } from "./retention.ts";
import { rendered } from "./render.ts";
import { needsTranslationToJapanese } from "../ai/translation-jobs.ts";
import { saveNote } from "../../packages/contracts/operations.ts";
import { socialLink, readPost, readVideo } from "./social.ts";
import { readBluesky } from "./bluesky.ts";
import { readStackOverflow } from "./stack-overflow.ts";
import { allowedSource } from "./selection.ts";
export const laterInput = z.strictObject({
  url: z.url().max(2048),
  saveNote: saveNote.optional(),
  shared: z.boolean().optional(),
});

function publicPage(raw: string) {
  const u = validateURL(raw);
  u.hash = "";
  for (const key of u.searchParams.keys()) {
    need(
      !/token|password|signature|secret|^key$|^auth|^x-amz-/i.test(key),
      "認証情報のない公開記事の URL を指定してください",
    );
  }
  return need(link(u.href, u.href));
}
export const subscription = z.object({
  url: z.string().max(4096),
  folder: z.string().max(200).default(""),
  render: z.boolean().default(false),
  examples: z.array(z.string().max(2048)).length(2).optional(),
  sourceId: z.string().optional(),
  fromArticleId: z.string().min(1).max(150).optional(),
});
const html = (raw: string) =>
  /^\s*(?:<!doctype\s+html|<html|<head|<body|<div|<main|<article|<script|<!--)/i.test(
    raw,
  ) && !/<(?:rss|feed|rdf:RDF)[\s>]/i.test(raw);
const masked = (url: string) => {
  const u = new URL(url);
  return u.search ? u.origin + u.pathname + "?…" : u.href;
};
function gate(res: Reply) {
  if ([401, 403].includes(res.status))
    throw new PageUnavailable("アクセス制限のため停止しました", 403);
  if (res.status !== 200)
    throw new PageUnavailable("取得できませんでした", 502);
  const text = decode(res);
  if (
    /<input[^>]*type=["']?password|<title>[^<]*(captcha|just a moment)/i.test(
      text,
    )
  )
    throw new PageUnavailable("ログイン・認証が必要です", 403);
  return text;
}
export class Collector {
  recognize = recognizeSpeech;
  async transcribeNext() {
    const db = this.db;
    const a = db.atomic(() => {
      const row = db.one(
        "SELECT body FROM library INDEXED BY queued_speech WHERE kind='articles' AND json_extract(body,'$.speech')='queued' ORDER BY seq LIMIT 1",
      );
      if (!row) return;
      const a: Article = JSON.parse(row.body);
      a.speech = "running";
      db.put("articles", a);
      return a;
    });
    if (!a) return false;
    const allowed = () => {
      const s = db.get("sources", a.sourceId);
      return s && !s.blocked && !s.url.includes("…") && s.status !== "停止";
    };
    const finish = (page?: ReturnType<typeof articleText>) =>
      db.atomic(() => {
        const current = db.get("articles", a.id);
        if (
          !current ||
          current.revision !== a.revision ||
          current.speech !== "running"
        )
          return;
        if (page && allowed()) {
          if (applyPage(db, current, page, true)) current.version++;
          delete current.speech;
          delete current.speechSeconds;
          db.run("DELETE FROM speech_parts WHERE article=?", current.id);
        } else current.speech = "failed";
        db.put("articles", current);
      });
    try {
      need(allowed());
      const checkpoint = speechCheckpoint(db, a, allowed);
      finish(
        await episodePage(a, this.fetch, (audio) =>
          this.recognize(audio, this.fetch, checkpoint),
        ),
      );
    } catch {
      finish();
    }
    return true;
  }
  db: Store;
  fetch: typeof fetchSite;
  render: typeof rendered;
  captures?: Captures;
  capture(source: Source, response: Reply) {
    if (
      !this.captures ||
      source.blocked ||
      source.url.includes("…") ||
      new URL(response.url).search
    )
      return;
    try {
      this.captures.record(source.id, response.bytes);
    } catch {
      console.error("capture unavailable");
    }
  }
  constructor(db: Store, fetch = fetchSite, render = rendered) {
    this.db = db;
    this.fetch = fetch;
    this.readerApi =
      fetch === fetchSite ? request : (url, headers) => fetch(url, { headers });
    this.youtubeApi = this.readerApi;
    this.render = render;
  }
  recoverPages() {
    const { db } = this;
    db.atomic(() => {
      for (const { body } of db.rows(
        "SELECT body FROM library WHERE kind='articles' AND json_extract(body,'$.speech')='running'",
      )) {
        const a: Article = JSON.parse(body);
        a.speech = "queued";
        db.put("articles", a);
      }
      for (const { body } of db.rows(
        "SELECT body FROM library WHERE kind='articles' AND json_extract(body,'$.content')='fetching'",
      )) {
        const a: Article = JSON.parse(body);
        a.content = a.saved || pendingRss(a) ? "queued" : "partial";
        db.put("articles", a);
      }
    });
  }
  private youtubeApi: typeof request;
  private async resolveFeed(input: URL) {
    return (
      theLetterHome(input) ??
      mediumSource(input)?.feed ??
      resolveChannel(input, this.fetch, this.youtubeApi)
    );
  }
  private async loadFeed(url: string, headers?: Record<string, string>) {
    const home = theLetterHome(new URL(url));
    if (home) {
      const latest = home + latestPosts;
      const response = await this.fetch(latest, {
        headers,
        origin: new URL(home).origin,
      });
      need(
        response.url === latest,
        "theLetter の新着一覧を確認できませんでした",
        409,
      );
      return response;
    }
    const endpoint = youtubeFeed(url);
    return endpoint
      ? this.youtubeApi(endpoint, headers)
      : this.fetch(url, { headers });
  }
  threadsApi = request;
  readerApi: typeof request;
  private reader(allowed?: () => boolean) {
    return jinaReader(this.db, allowed, this.readerApi);
  }
  private readonly pendingImages = new Map<string, Promise<Reply>>();
  fetchImage(src: string) {
    const pending = this.pendingImages.get(src);
    if (pending) return pending;
    const image = (
      isThreadsImage(src)
        ? this.threadsApi(src)
        : this.fetch(src, { kind: "image" })
    ).finally(() => this.pendingImages.delete(src));
    this.pendingImages.set(src, image);
    return image;
  }
  stackoverflow = readStackOverflow;
  bluesky = readBluesky;
  post = readPost;
  video = readVideo;
  private async fetchArticle(
    url: string,
    kind: "manual" | "document",
    allowed?: () => boolean,
    excerpt?: string[],
  ) {
    const reader = this.reader(allowed);
    const page = publicPage(url);
    const target = socialLink(page);
    const extract = async (resolved: NonNullable<typeof target>) => {
      if (resolved.kind === "threads")
        return readThreads(resolved, this.threadsApi, reader);
      return {
        final: resolved.url,
        item: await {
          x: this.post,
          bluesky: this.bluesky,
          youtube: this.video,
          stackoverflow: this.stackoverflow,
        }[resolved.kind](resolved.id),
      };
    };
    if (target) return extract(target);
    const medium = await readMedium(page, this.fetch);
    if (medium) return { item: medium, final: mediumPermalink(page) };
    const response = await this.fetch(page, { kind });
    const final = publicPage(response.url);
    const redirect = socialLink(final);
    if (redirect) return extract(redirect);
    const raw = gate(response);
    need(html(raw), "記事ページの URL を指定してください", 422);
    const item = await readArticle(raw, page, response, reader, excerpt);
    if (!item.paragraphs.length)
      throw new PageUnavailable("記事の本文を取得できませんでした", 422);
    return { item, final };
  }
  async refreshArticle(input: unknown) {
    const { id, revision, action } = refreshInput.parse(input);
    const { db } = this;
    // Only opening the reader requests the rest of an excerpt. Marking an
    // entire folder read must never trigger a fan-out to publisher sites.
    if (action === "expand")
      return db.atomic(() => {
        const a = db.article(id);
        if (
          a.revision === revision &&
          a.content === "partial" &&
          !a.speech &&
          (!a.episode || a.episode.transcriptUrl) &&
          !a.saved &&
          !a.rss &&
          !a.muted &&
          (a.url || a.episode?.transcriptUrl) &&
          allowedSource(db.get("sources", a.sourceId))
        ) {
          a.content = "queued";
          db.put("articles", a);
        }
        return a;
      });
    const current = () => {
      const a = db.article(id);
      need(
        a.revision === revision,
        "記事が更新されました。最新版を開いてください",
        409,
      );
      const source = db.get("sources", a.sourceId);
      need(
        source &&
          !source.blocked &&
          !source.url.includes("…") &&
          source.status !== "停止",
        "この配信元の記事は更新できません",
        403,
      );
      need(
        a.content !== "fetching" && a.content !== "queued",
        "本文を取得中です",
        409,
      );
      return a;
    };
    if (action === "transcribe")
      return db.atomic(() => {
        const a = current();
        need(a.episode, "音声がありません");
        if (a.speech === "queued" || a.speech === "running") return a;
        need(
          !pendingRss(a) &&
            !["queued", "running"].includes(a.reading?.brief?.status ?? ""),
          "要約の完了をお待ちください",
          409,
        );
        a.speech = "queued";
        db.put("articles", a);
        return a;
      });
    need(
      !["queued", "running"].includes(current().speech ?? ""),
      "書き起こし中です",
      409,
    );
    if (action !== "extract")
      return db.atomic(() => regenerate(db, current(), action));
    const before = current();
    need(!before.episode, "エピソードの書き起こしを使ってください", 422);
    need(before.url, "元の記事の URL がありません", 422);
    const { item } = await this.fetchArticle(
      before.url,
      "manual",
      () => {
        const a = current();
        const source = db.get("sources", a.sourceId);
        return (
          a.url === before.url &&
          a.sourceId === before.sourceId &&
          !!source &&
          canShareSource(source)
        );
      },
      before.content === "excerpt" || before.content === "partial"
        ? before.paragraphs
        : undefined,
    );
    need(
      !endsInExcerpt(item.paragraphs) ||
        item.paragraphs.join("").length >= before.paragraphs.join("").length,
      "抜粋しか取得できなかったため元の本文を残しました",
      422,
    );
    await highlightCode([item]);
    return db.atomic(() => {
      const a = current();
      if (applyPage(db, a, item, true)) {
        a.version++;
        db.put("articles", a);
      }
      return a;
    });
  }
  async expandNext() {
    const { db } = this;
    const job = db.atomic(() => {
      const row = db.one(
        "SELECT body FROM library INDEXED BY queued_fulltext WHERE kind='articles' AND json_extract(body,'$.content')='queued' ORDER BY seq LIMIT 1",
      );
      if (!row) return;
      const a: Article = JSON.parse(row.body);
      a.content = "fetching";
      db.put("articles", a);
      return a;
    });
    if (!job) return false;
    const opened = !job.saved && !pendingRss(job);
    const allowed = (a: Article) => {
      const source = db.get("sources", a.sourceId);
      if (opened && !a.saved && !pendingRss(a))
        return !a.muted && a.sourceId === job.sourceId && allowedSource(source);
      return (
        source &&
        (a.saved ||
          (pendingRss(a) && matchesRss(a, rssProvider(db.settings, source)))) &&
        (!source.single || !!a.episode?.transcriptUrl) &&
        !source.blocked &&
        !source.url.includes("…") &&
        source.status !== "停止"
      );
    };
    const stillAllowed = () => {
      const a = db.get("articles", job.id);
      return (
        !!a &&
        a.content === "fetching" &&
        a.revision === job.revision &&
        a.sourceId === job.sourceId &&
        !!allowed(a)
      );
    };
    let page: ReturnType<typeof articleText> | undefined;
    try {
      need(allowed(job));
      const candidate: ReturnType<typeof articleText> = job.episode
        ? await episodePage(job, this.fetch)
        : (
            await this.fetchArticle(
              job.url,
              "document",
              stillAllowed,
              job.paragraphs,
            )
          ).item;
      if (
        job.episode ||
        candidate.video?.starts.length ||
        (candidate.paragraphs.length && socialLink(job.url, false)) ||
        candidate.paragraphs.join("").length > job.paragraphs.join("").length
      )
        page = candidate;
    } catch {
      // Keep the RSS excerpt. Never surface URLs or private query parameters.
    }
    if (page) await highlightCode([page]);
    db.atomic(() => {
      const a = db.get("articles", job.id);
      if (
        !a ||
        a.content !== "fetching" ||
        (!opened && !pendingRss(a) && a.reading?.at !== job.reading?.at) ||
        a.revision !== job.revision
      )
        return;
      a.content = "excerpt";
      if (page && allowed(a)) {
        try {
          // Keep the cover that the reader is already showing. A newly
          // discovered social preview would push the first paragraph down.
          // Inline photos and their captions remain part of the page.
          applyPage(db, a, opened ? { ...page, image: a.image } : page);
        } catch (error) {
          if (!(error instanceof Problem) || error.status !== 413) throw error;
        }
      }
      a.version++;
      db.put("articles", a);
    });
    return true;
  }
  async later(input: unknown, device: string) {
    const payload = laterInput.parse(input);
    const raw = publicPage(payload.url);
    const url = socialLink(raw)?.url ?? mediumPermalink(raw);
    const note = payload.saveNote;
    const { db } = this;
    function existing(href: string) {
      return db.one(
        "SELECT h.id FROM headlines h JOIN library l ON l.id=h.id AND l.kind='articles' WHERE h.url=? ORDER BY json_extract(l.body,'$.duplicateOf') IS NOT NULL,h.published DESC,h.id LIMIT 1",
        href,
      )?.id as string | undefined;
    }
    function saveReading(id: string) {
      const a = db.article(id);
      const append =
        note && !a.memos?.some((m) => m.kind === "saved" && m.text === note);
      if (!append && a.saved) return a;
      apply(db, device, [
        ...(!a.saved
          ? [
              {
                id: randomUUID(),
                target: id,
                field: "saved" as const,
                value: true,
                base: a.version,
              },
            ]
          : []),
        ...(append
          ? [
              {
                id: randomUUID(),
                target: id,
                field: "memo" as const,
                value: {
                  id: randomUUID(),
                  kind: "saved" as const,
                  text: note,
                  createdAt: db.now(),
                },
                base: a.version,
              },
            ]
          : []),
      ]);
      return db.article(id);
    }
    const save = (id: string) =>
      db.atomic(() => {
        const a = saveReading(id);
        if (
          payload.shared &&
          a.reading &&
          !a.reading.parallel &&
          needsTranslationToJapanese(a)
        ) {
          a.reading.parallel = true;
          db.put("articles", a);
        }
        return a;
      });
    const known = existing(url) ?? (raw !== url ? existing(raw) : undefined);
    if (known) return save(known);
    const { item, final } = await this.fetchArticle(url, "manual").catch(
      (error) => {
        if (!(error instanceof PageUnavailable)) throw error;
        // Keep the user's URL, never the redirect target or an access-denied page.
        const { hostname, pathname } = new URL(url);
        return {
          final: url,
          item: { title: hostname + pathname, paragraphs: [] },
        };
      },
    );
    await highlightCode([item]);
    const site = new URL(final);
    const sourceId = singleSource(site);
    return db.atomic(() => {
      const prior = existing(final);
      if (prior) return save(prior);
      const source: Source = db.get("sources", sourceId) ?? {
        id: sourceId,
        url: site.origin,
        title:
          (
            {
              "x.com": "X",
              "www.threads.com": "Threads",
              "bsky.app": "Bluesky",
              "www.youtube.com": "YouTube",
              "stackoverflow.com": "Stack Overflow",
            } as Record<string, string>
          )[site.hostname] ?? site.hostname,
        folder: "",
        single: true,
        status: "単体記事",
        muted: false,
        blocked: false,
        render: false,
      };
      db.put("sources", source);
      ingest(db, source, {
        title: source.title,
        items: [
          {
            ...item,
            title: item.title || site.hostname,
            guid: final,
            url: final,
            tags: [],
            published: db.now(),
          },
        ],
      });
      return save(digest(sourceId + "\0" + final));
    });
  }
  async preview(input: unknown) {
    const { url, render, examples } = subscription.parse(input);
    need(!new URL(url).search);
    const res = await this.fetch(url);
    const raw = gate(res);
    const page = inspect(
      render ? await this.render(res.url, raw) : raw,
      res.url,
    );
    const rule = infer(page.links, need(examples));
    return {
      links: extract(page.links, rule).map(({ url, title }) => ({
        url,
        title,
      })),
    };
  }
  async discover(
    url: string,
    js = false,
    fromArticleId?: string,
  ): Promise<FeedDiscovery> {
    const resolved = await this.resolveFeed(validateURL(url));
    if (resolved) url = resolved;
    const response = await this.loadFeed(url);
    let raw = gate(response);
    const newsletter = theLetterFeed(raw, response.url);
    if (newsletter || resolved || !html(raw)) {
      const feed = newsletter ?? parseFeed(raw, response.url);
      return {
        feeds: [
          {
            url,
            title: feed.title,
            headlines: feed.items.slice(0, 3).map((i) => i.title),
          },
        ],
        links: [],
      };
    }
    if (js) {
      need(!new URL(url).search);
      raw = await this.render(response.url, raw);
    }
    const page = inspect(raw, response.url);
    if (
      fromArticleId &&
      !page.feeds.length &&
      this.db.article(fromArticleId).url === url
    ) {
      const home = new URL("/", response.url).href;
      if (home !== response.url) {
        try {
          const root = await this.fetch(home);
          page.feeds.push(...inspect(gate(root), root.url).feeds);
        } catch {
          /* retain the original page links */
        }
      }
    }
    const feeds = [];
    for (const item of page.feeds.slice(0, 5)) {
      try {
        const r = await this.fetch(item.url);
        const feed = parseFeed(gate(r), r.url);
        feeds.push({
          ...item,
          title: feed.title,
          headlines: feed.items.slice(0, 3).map((i) => i.title),
        });
      } catch {
        /* inaccessible candidate */
      }
    }
    return {
      feeds,
      links: page.links.map(({ url, title }) => ({ url, title })),
    };
  }
  async subscribe(
    input: unknown,
    budget?: { remaining: number },
    extraFolders?: string[],
  ) {
    const config = subscription.parse(input);
    const raw = validateURL(config.url);
    const resolved = await this.resolveFeed(raw);
    const u = resolved ? new URL(resolved) : raw;
    if (resolved) config.render = false;
    u.hash = "";
    const id = config.sourceId || digest(u.href);
    const prior = this.db.get("sources", id);
    if (config.sourceId) {
      need(prior);
      need(
        config.url === prior?.url || !this.db.get("sources", digest(u.href)),
        "その URL は登録済みです",
        409,
      );
    }
    need(!(config.fromArticleId && config.sourceId));
    const join = (s: Source) => {
      attachSelected(this.db, s, config.fromArticleId);
      return s;
    };
    if (prior && !config.sourceId && prior.status !== "停止")
      return this.db.atomic(() => join(prior));
    const url =
      prior?.status !== "停止" && config.url === prior?.url
        ? this.db.open(
            need(this.db.one("SELECT url FROM polls WHERE id=?", id)).url,
          )
        : u.href;
    need(!config.render || !new URL(url).search);
    const source: Source = {
      id,
      title: u.hostname,
      folder: config.folder,
      extraFolders,
      blocked: !!new URL(url).search,
      muted: false,
      status: "正常",
      ...prior,
      render: config.render,
      url: masked(url),
    };
    const res = await this.loadFeed(url);
    const { feed, rule } = await this.parse(
      gate(res),
      res.url,
      source,
      undefined,
      config.examples,
    );
    if (budget)
      need(
        feed.items.length <= budget.remaining,
        "OPML の記事数が上限に達しました",
        413,
      );
    await highlightCode(feed.items);
    const registered = this.db.atomic(() => {
      const current = this.db.get("sources", id);
      if (current && !config.sourceId && current.status !== "停止")
        return join(current);
      if (current)
        Object.assign(source, {
          folder: current.folder,
          muted: current.muted,
          blocked: current.blocked,
        });
      source.status = "正常";
      source.title = feed.title.slice(0, 200);
      source.icon = feed.icon || link("/favicon.ico", res.url);
      if (new URL(url).search) source.blocked = true;
      this.db.put("sources", source);
      this.db.run(
        "REPLACE INTO polls(id,url,rule,etag,modified,due,generation) VALUES(?,?,?,?,?,?,?)",
        id,
        this.db.seal(url),
        JSON.stringify(rule ?? null),
        res.headers.etag ?? null,
        res.headers["last-modified"] ?? null,
        this.next(source, res, 0),
        1 +
          (this.db.one("SELECT generation FROM polls WHERE id=?", id)
            ?.generation || 0),
      );
      join(source);
      ingest(this.db, source, feed, config.fromArticleId);
      return source;
    });
    if (registered === source) {
      if (budget) budget.remaining -= feed.items.length;
      this.capture(registered, res);
    }
    return registered;
  }
  async parse(
    raw: string,
    url: string,
    s: Source,
    previous?: Extract,
    examples?: string[],
  ) {
    const newsletter = theLetterFeed(raw, url);
    if (newsletter) {
      await this.readListing(s, newsletter.items);
      return { feed: newsletter, rule: undefined };
    }
    if (!html(raw)) {
      need(
        !previous,
        "一覧からフィードに変更されました。再設定してください",
        409,
      );
      return { feed: parseFeed(raw, url), rule: undefined };
    }
    need(
      !new URL(url).search && !s.url.includes("…"),
      "秘密 URL は DOM 解析できません",
    );
    need(
      previous || examples,
      "一覧の構造が変わりました。再設定してください",
      409,
    );
    const page = inspect(s.render ? await this.render(url, raw) : raw, url);
    const rule =
      previous ??
      infer(page.links, need(examples, "二つの記事を選んでください"));
    const items: Feed["items"] = extract(page.links, rule);
    await this.readListing(s, items);
    const feed: Feed = { title: page.title, items };
    return { feed, rule };
  }
  private async readListing(s: Source, items: Feed["items"]) {
    const existing = this.db.many(
      "articles",
      items.map((item) => digest(s.id + "\0" + item.url)),
    );
    let remaining = 10;
    for (const item of items) {
      const prior = existing.get(digest(s.id + "\0" + item.url));
      if (prior) {
        item.paragraphs = prior.paragraphs;
        item.inserts = prior.inserts;
        item.headings = prior.headings;
        item.quotedPost = prior.quotedPost;
        item.codeBlocks = prior.codeBlocks;
        item.syntax = prior.syntax;
        item.image ??= prior.image;
        continue;
      }
      if (remaining-- <= 0) continue;
      try {
        const response = await this.fetch(item.url);
        const page = await readArticle(
          gate(response),
          item.url,
          response,
          this.reader(() => {
            const latest = this.db.get("sources", s.id);
            return canShareSource(s) && (!latest || canShareSource(latest));
          }),
        );
        if (!page.paragraphs.length) continue;
        item.paragraphs = page.paragraphs;
        item.inserts = page.inserts;
        item.headings = page.headings;
        item.quotedPost = page.quotedPost;
        item.codeBlocks = page.codeBlocks;
        item.image ??= page.image;
      } catch {
        /* Listing remains readable with a link to the original. */
      }
    }
  }
  next(s: Source, res: Reply | undefined, errors: number) {
    const retry = res?.headers["retry-after"];
    const max = Number(
      /max-age=(\d+)/.exec(res?.headers["cache-control"] || "")?.[1] || 0,
    );
    const high = retry
      ? Number(retry) ||
        Math.ceil((Date.parse(retry) - this.db.now()) / 1000) ||
        0
      : 0;
    const delay = Number(
      rules([
        {
          op: "next",
          low: s.render ? 7200 : res?.status === 304 ? 3600 : 1800,
          key: errors,
          high: Math.ceil(Math.min(604800, Math.max(0, max, high))),
        },
      ])[0],
    );
    need(Number.isSafeInteger(delay) && delay > 0);
    return this.db.now() + delay * 1000 + Math.floor(Math.random() * 15000);
  }
  async refresh(id: string) {
    const db = this.db;
    const poll = db.atomic(() =>
      need(
        db.one(
          "UPDATE polls SET generation=generation+1,lease=? WHERE id=? AND lease<=? RETURNING *",
          db.now() + 240000,
          id,
          db.now(),
        ),
        "巡回中または停止中です",
        409,
      ),
    );
    const source = need(db.get("sources", id));
    const url = db.open(poll.url);
    let res: Reply | undefined;
    const valid = () =>
      db.one(
        "SELECT 1 FROM polls WHERE id=? AND generation=? AND lease>?",
        id,
        poll.generation,
        db.now(),
      );
    try {
      const headers: Record<string, string> = {};
      if (poll.etag) headers["if-none-match"] = poll.etag;
      if (poll.modified) headers["if-modified-since"] = poll.modified;
      res = await this.loadFeed(url, headers);
      const feed =
        res.status === 304
          ? undefined
          : (
              await this.parse(
                gate(res),
                res.url,
                source,
                JSON.parse(poll.rule),
              )
            ).feed;
      if (feed) await highlightCode(feed.items);
      const response = res;
      const result = db.atomic(() => {
        need(valid(), "巡回権限が失効しました", 409);
        const current = need(db.get("sources", id));
        const count = feed ? ingest(db, current, feed) : 0;
        db.run(
          "UPDATE polls SET lease=0,due=?,failures=0,etag=?,modified=? WHERE id=?",
          this.next(source, response, 0),
          feed ? (response.headers.etag ?? null) : poll.etag,
          feed ? (response.headers["last-modified"] ?? null) : poll.modified,
          id,
        );
        db.put("sources", { ...current, status: "正常" });
        return { count };
      });
      if (feed) this.capture(need(db.get("sources", id)), response);
      return result;
    } catch (error) {
      db.atomic(() => {
        if (!valid()) return;
        const hold =
          error instanceof Problem && [403, 409, 413].includes(error.status);
        db.run(
          "UPDATE polls SET lease=0,failures=failures+1,due=? WHERE id=?",
          hold
            ? Number.MAX_SAFE_INTEGER
            : this.next(source, res, poll.failures + 1),
          id,
        );
        db.put("sources", {
          ...need(db.get("sources", id)),
          status: hold ? "要確認" : "再試行待ち",
        });
      });
      throw error;
    }
  }
}
