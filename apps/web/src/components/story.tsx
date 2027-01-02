import { useQuery } from "@tanstack/react-query";
import {
  ExternalLink,
  ThumbsUp,
  ThumbsDown,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Ellipsis,
  NotebookPen,
  CirclePlay,
  Sparkles,
  PanelLeft,
  PanelLeftClose,
} from "lucide-react";
import { Fragment, useImperativeHandle, useRef, useState } from "react";
import type { ReactNode } from "react";

import { dateLabel, op, safeUrl, title } from "../lib/library";
import type { Article, ArticleInsert } from "../lib/library";
import { currentParagraph, selectedPassage } from "../lib/passage";
import { useReadingPosition } from "../lib/reading-position";
import { enqueue, request } from "../lib/session";
import { useReader } from "../lib/view";
import {
  OriginalLink,
  ShareButton,
  BookmarkButton,
  UnreadButton,
  StarButton,
} from "./article-buttons";
import { ArticleImageRetry, Blank, SafeImage, Stamp } from "./common";
import { Brief, FinishLater } from "./later";
import { PodcastPlayer, TranscriptCue } from "./podcast";
import { SelectionMenu } from "./selection-menu";
import { TranscriptFollow } from "./transcript-follow";
import {
  useTranslation,
  TranslationMenu,
  TranslationStatus,
  Paragraph,
} from "./translation";
import { IconButton } from "./ui/controls";

export function useRevision(current: Article | undefined, target?: number) {
  const historical = Boolean(current && target && target !== current.revision);
  const older = useQuery({
    queryKey: ["article", current?.id, target],
    enabled: historical,
    queryFn: () =>
      request<Article>(
        `articles/${encodeURIComponent(current?.id ?? "")}?revision=${target}`
      ),
    staleTime: Infinity,
  });
  if (!historical || !current) {
    return { article: current };
  }
  if (!older.data) {
    return {
      error: older.error
        ? "この版を取得できませんでした。"
        : "記事を読み込んでいます。",
    };
  }
  const {
    title: heading,
    url,
    paragraphs,
    image,
    revision,
    published,
  } = older.data;
  return {
    article: {
      ...current,
      rss: undefined,
      reading:
        current.reading?.revision === revision ? current.reading : undefined,
      content: undefined,
      title: heading,
      url,
      paragraphs,
      video: older.data.video,
      quotedPost: older.data.quotedPost,
      episode: older.data.episode,
      inserts: older.data.inserts,
      headings: older.data.headings,
      codeBlocks: older.data.codeBlocks,
      syntax: older.data.syntax,
      image,
      revision,
      published,
    },
  };
}

function wholeParagraph(
  article: Article,
  reading: ReturnType<typeof useTranslation>,
  paragraph: number
) {
  const translation =
    reading.mode === "translated" &&
    article.codeBlocks?.[paragraph] === undefined
      ? reading.lines[paragraph]
      : undefined;
  return {
    paragraph,
    translation,
    quote: translation ?? article.paragraphs[paragraph],
    offset: 0,
  };
}

export function Story({
  article,
  latest,
  step,
  prev,
  next,
  focus,
  toggleFocus,
  back,
  onLatest,
}: {
  article: Article;
  latest: number;
  step: (delta: number) => void;
  prev: boolean;
  next: boolean;
  focus: boolean;
  toggleFocus: () => void;
  back: () => void;
  onLatest: () => void;
}) {
  const { open, place, tools } = useReader();
  const reading = useTranslation(article);
  const [imageRetry, setImageRetry] = useState(0);
  const ref = useReadingPosition(article, place.p, reading.single);
  const picked = useRef<ReturnType<typeof selectedPassage>>(undefined);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const url = safeUrl(article.url);
  const grab = () => {
    picked.current = selectedPassage(ref.current, article);
  };
  const current = () =>
    selectedPassage(ref.current, article)?.paragraph ??
    currentParagraph(ref.current);
  const ask = (
    paragraphShortcut = true,
    pickedNow = selectedPassage(ref.current, article) ?? picked.current
  ) => {
    const paragraph = pickedNow?.paragraph ?? currentParagraph(ref.current);
    open({
      kind: "chat",
      article,
      paragraph,
      translated: pickedNow?.translation !== undefined,
      selection:
        pickedNow?.quote ??
        (paragraphShortcut ? article.paragraphs[paragraph] : undefined),
    });
    picked.current = undefined;
  };
  const annotate = () => {
    const { paragraph, translation, quote, offset } =
      selectedPassage(ref.current, article) ??
      picked.current ??
      wholeParagraph(article, reading, currentParagraph(ref.current));
    if (!quote) {
      return;
    }
    open({
      kind: "annotation",
      article,
      mark: {
        id: crypto.randomUUID(),
        quote,
        translation,
        note: "",
        tags: [],
        revision: article.revision,
        paragraph,
        start: offset,
      },
    });
    picked.current = undefined;
  };
  const translate = () => reading.toggle(current());
  useImperativeHandle(tools, () => ({
    ask,
    annotate,
    translate,
    resetTranslation: reading.reset,
    retryImages: () => setImageRetry((attempt) => attempt + 1),
    original: () => reading.change("original"),
    bilingual: () => reading.change("bilingual"),
    translated: () => reading.change("translated"),
    viewMenu: () => trigger.current?.click(),
  }));
  const move = (
    <>
      <IconButton
        shortcut="previous"
        label="前の記事"
        disabled={!prev}
        onClick={() => step(-1)}
      >
        <ChevronUp />
      </IconButton>
      <IconButton
        shortcut="next"
        label="次の記事"
        disabled={!next}
        onClick={() => step(1)}
      >
        <ChevronDown />
      </IconButton>
    </>
  );
  return (
    <>
      <div className="tools">
        <IconButton visibility="single" label="一覧に戻る" onClick={back}>
          <ChevronLeft />
        </IconButton>
        <IconButton
          visibility="wide"
          label={focus ? "一覧を表示" : "本文だけを表示"}
          onClick={toggleFocus}
        >
          {focus ? <PanelLeft /> : <PanelLeftClose />}
        </IconButton>
        <div className="wide moves">{move}</div>
        <span className="grow" />
        <UnreadButton
          active={!article.read}
          change={(unread) =>
            enqueue(op(article, { field: "read", value: !unread }))
          }
        />
        <BookmarkButton
          active={article.saved}
          change={(saved) =>
            enqueue(op(article, { field: "saved", value: saved }))
          }
        />
        <IconButton
          label="記事のメモ"
          shortcut="memos"
          onClick={() => open({ kind: "memos" })}
        >
          <NotebookPen />
        </IconButton>
        <TranslationMenu
          reading={reading}
          current={current}
          triggerRef={trigger}
        />
        <IconButton
          label="AI に質問"
          shortcut="ask"
          onPointerDown={grab}
          onClick={() => ask(false)}
        >
          <Sparkles />
        </IconButton>
        {url && <OriginalLink href={url} />}
      </div>
      <TranslationStatus reading={reading} />
      <SelectionMenu
        onAsk={(passage) => ask(true, passage)}
        key={`${article.id}/${article.revision}`}
        article={article}
        root={ref}
      />
      <div className="paper" ref={ref}>
        <article className="story">
          {article.revision !== latest && (
            <div className="notice">
              記事が更新されました{" "}
              <button type="button" onClick={onLatest}>
                最新版を開く
              </button>
            </div>
          )}
          {article.episode && (
            <PodcastPlayer
              key={article.id}
              article={article}
              episode={article.episode}
            />
          )}
          <div className={article.episode ? "episode-notes" : undefined}>
            <Byline article={article} />
            <ArticleImageRetry value={imageRetry}>
              <ArticleCopy article={article} p={place.p} reading={reading} />
            </ArticleImageRetry>
            <Tags tags={article.tags} />

            <footer>
              <Feedback article={article} />
            </footer>
            {place.view === "saved" && article.saved && (
              <FinishLater article={article} />
            )}
            <OtherSources article={article} />
          </div>
        </article>
      </div>
      {article.episode && (
        <TranscriptFollow
          key={`${article.id}/${article.revision}/${place.p}`}
          article={article}
          root={ref}
          linked={place.p !== undefined}
        />
      )}
      <div className="bottom-nav single">{move}</div>
    </>
  );
}

function Feedback({ article }: { article: Article }) {
  const { notify } = useReader();
  const vote = article.feedback;
  const respond = async (value: "more" | "less") => {
    const next = vote === value ? undefined : value;
    await enqueue(op(article, { field: "feedback", value: next ?? "clear" }));
    notify(next ? "似た記事の評価を更新しました" : "評価を取り消しました");
  };
  return (
    <div className="feedback">
      <span>似た記事</span>
      <IconButton
        label="似た記事をもっと読みたい"
        aria-pressed={vote === "more"}
        onClick={() => respond("more")}
      >
        <ThumbsUp /> <span className="vote-label">増やす</span>
      </IconButton>
      <IconButton
        label="似た記事を減らしたい"
        aria-pressed={vote === "less"}
        onClick={() => respond("less")}
      >
        <ThumbsDown /> <span className="vote-label">減らす</span>
      </IconButton>
    </div>
  );
}

function Byline({ article }: { article: Article }) {
  const { navigate, open } = useReader();
  const url = safeUrl(article.url);
  return (
    <div className="byline">
      <Stamp id={article.sourceId} />
      <button
        type="button"
        className="source-name"
        title={article.source}
        onClick={() => navigate({ view: "source", filter: article.sourceId })}
      >
        {title(article.source)}
      </button>
      <time>{dateLabel(article.published)}</time>
      <span className="grow" />
      <span className="rating">
        {url && <OriginalLink href={url} />}
        <ShareButton article={article} />
        <StarButton
          active={article.level === "star"}
          change={(starred) =>
            enqueue(
              op(article, { field: "manual", value: starred ? "star" : "off" })
            )
          }
        />
        <IconButton
          label="記事の操作"
          onClick={() => open({ kind: "article", article })}
        >
          <Ellipsis />
        </IconButton>
      </span>
    </div>
  );
}

export function Tags({ tags }: { tags: string[] }) {
  const { navigate } = useReader();
  return (
    <div className="tags">
      {tags.map((tag) => (
        <button
          type="button"
          key={tag}
          onClick={() => navigate({ view: "tag", filter: tag })}
        >
          #{tag}
        </button>
      ))}
    </div>
  );
}

function ArticleMedia({
  item,
  article,
  index,
}: {
  item: ArticleInsert;
  article: Article;
  index: number;
}) {
  if (item.kind === "photo") {
    return (
      <figure className="reader-photo">
        <SafeImage
          target={`inline/${article.revision}/${index}/${encodeURIComponent(article.id)}`}
          alt={item.label}
          url={item.url}
        />
        {(item.caption || item.label) && (
          <figcaption>{item.caption || item.label}</figcaption>
        )}
      </figure>
    );
  }
  const transcript = item.kind === "transcript";
  return (
    <details className="reader-details">
      <summary>
        {transcript ? "字幕" : item.label || "詳細"}
        {transcript && item.label && <small>{item.label}</small>}
      </summary>
      {item.lines.map((line, i) => {
        const time =
          transcript && /^(?:\d{1,2}:)?\d{1,2}:\d{2}(?=\s)/u.exec(line)?.[0];
        return (
          <div key={i}>
            {time && <span>{time}</span>}
            {time ? line.slice(time.length).trimStart() : line}
          </div>
        );
      })}
    </details>
  );
}

function articleInserts(article: Article) {
  const inserts = new Map<number, React.ReactNode[]>();
  for (const [index, item] of (article.inserts ?? []).entries()) {
    const group = inserts.get(item.before) ?? [];
    group.push(
      <ArticleMedia key={index} index={index} item={item} article={article} />
    );
    inserts.set(item.before, group);
  }
  return inserts;
}

function VideoCaption({ video }: { video: NonNullable<Article["video"]> }) {
  const subtitleLabel = video.automatic
    ? "書き起こし · 自動字幕"
    : "書き起こし · 公開字幕";
  return (
    <small>
      {video.starts.length
        ? subtitleLabel
        : "字幕がないため、動画の説明を表示しています"}
    </small>
  );
}
function ArticleHeading({ article }: { article: Article }) {
  return (
    <>
      {!article.episode && (
        <h1
          dir="auto"
          className={article.level === "highlight" ? "marked" : ""}
        >
          {title(article.title)
            .split(/(?<=、)/u)
            .map((part, index) => (
              <span className="phrase" key={index}>
                {part}
              </span>
            ))}
        </h1>
      )}
      {article.video && <VideoCaption video={article.video} />}
    </>
  );
}
export function ArticleCopy({
  article,
  p,
  reading,
}: {
  article: Article;
  p?: string;
  reading?: ReturnType<typeof useTranslation>;
}) {
  const inserts = articleInserts(article);
  return (
    <>
      <ArticleHeading article={article} />

      <Brief article={article} />
      {!article.episode &&
        !article.inserts?.some((item) => item.kind === "photo") && (
          <SafeImage
            target={`article/${encodeURIComponent(article.id)}`}
            className="hero"
            url={article.image}
          />
        )}
      {inserts.get(0)}
      {article.paragraphs.map((body, index) => (
        <Fragment key={index}>
          {article.episode?.starts?.[index] !== undefined && (
            <TranscriptCue
              article={article}
              index={index}
              seconds={article.episode.starts[index]}
              translation={
                reading?.mode === "translated"
                  ? reading.lines[index]
                  : undefined
              }
            />
          )}
          {article.video?.starts[index] !== undefined && (
            <Playback article={article} seconds={article.video.starts[index]} />
          )}
          <PostQuote
            post={
              article.quotedPost?.paragraph === index
                ? article.quotedPost
                : undefined
            }
          >
            <Paragraph
              index={index}
              article={article}
              text={body}
              cited={String(index) === p}
              reading={reading}
            />
          </PostQuote>
          {inserts.get(index + 1)}
        </Fragment>
      ))}
      <ArticleEnd article={article} />
    </>
  );
}

function quotedPostUrl(id?: string) {
  if (!id) {
    return;
  }
  if (/^\d{1,20}$/u.test(id)) {
    return `https://x.com/i/status/${id}`;
  }
  if (
    /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253})\/post\/[A-Za-z0-9_-]{1,80}$/u.test(
      id
    )
  ) {
    return `https://bsky.app/profile/${id}`;
  }
}
function PostQuote({
  post,
  children,
}: {
  post?: Article["quotedPost"];
  children: ReactNode;
}) {
  if (!post) {
    return children;
  }
  const url = quotedPostUrl(post.id);
  const author = (
    <>
      <span>引用元</span>
      <strong>{post.name}</strong>
      <span>{post.handle && `@${post.handle}`}</span>
    </>
  );
  return (
    <div className="post-quote">
      {url ? (
        <a
          className="post-author"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {author}
          <ExternalLink size={16} />
        </a>
      ) : (
        <div className="post-author">{author}</div>
      )}
      {children}
    </div>
  );
}

function ArticleEnd({ article }: { article: Article }) {
  if (article.content === "queued" || article.content === "fetching") {
    return <output>本文を取得中…</output>;
  }
  if (
    article.content === "excerpt" ||
    (article.content === "partial" && !article.episode)
  ) {
    return <small>抜粋のみ</small>;
  }
  if (
    !article.paragraphs.length &&
    !article.inserts?.length &&
    !article.video
  ) {
    return <Blank title="配信元から本文が届いていません。" />;
  }
  return null;
}

function OtherSources({ article }: { article: Article }) {
  const { library, navigate } = useReader();
  if (!article.storyId) {
    return null;
  }
  const hidden = new Set(
    library.sources
      .filter((s) => s.muted || s.status === "停止")
      .map((s) => s.id)
  );
  const peers = library.articles
    .filter(
      (row) =>
        row.storyId === article.storyId &&
        row.sourceId !== article.sourceId &&
        !row.muted &&
        !hidden.has(row.sourceId)
    )
    .toSorted((a, b) => b.published - a.published)
    .slice(0, 5);
  if (!peers.length) {
    return null;
  }
  return (
    <section className="other-sources">
      <h3>ほかの配信元から</h3>
      {peers.map((row) => (
        <button
          key={row.id}
          type="button"
          onClick={() => navigate({ view: "all", item: row.id })}
        >
          <small>{row.source}</small>
          {title(row.title)}
        </button>
      ))}
    </section>
  );
}

function Playback({ article, seconds }: { article: Article; seconds: number }) {
  const href = safeUrl(article.url);
  if (!href) {
    return null;
  }
  const target = new URL(href);
  target.searchParams.set("t", `${seconds}s`);
  const stamp = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <a
      href={target.href}
      target="_blank"
      rel="noopener noreferrer"
      className="playback-time"
      aria-label={`${stamp} から再生`}
    >
      <CirclePlay size={17} />
      {stamp}
    </a>
  );
}
