import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Circle,
  Ellipsis,
  ExternalLink,
  MessageCircle,
  PanelLeft,
  PanelLeftClose,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { dateLabel, op, safeUrl, title } from "../lib/library";
import type { Article } from "../lib/library";
import { enqueue, request } from "../lib/session";
import { citationFor, useReader } from "../lib/view";
import { Blank, SafeImage, Stamp } from "./common";
import { Action, IconButton } from "./ui/controls";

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
      title: heading,
      url,
      paragraphs,
      image,
      revision,
      published,
    },
  };
}

function selection(root: HTMLElement | null) {
  const range = window.getSelection();
  if (
    !range?.rangeCount ||
    range.isCollapsed ||
    !root?.contains(range.anchorNode) ||
    !root.contains(range.focusNode)
  ) {
    return;
  }
  const paragraph = range
    .getRangeAt(0)
    .startContainer.parentElement?.closest<HTMLElement>("[data-paragraph]");
  if (!paragraph) {
    return;
  }
  const selected = range.getRangeAt(0);
  const pieces = [
    ...root.querySelectorAll<HTMLElement>("[data-paragraph]"),
  ].flatMap((node) => {
    if (!selected.intersectsNode(node) || !node.firstChild) {
      return [];
    }
    const start =
      selected.startContainer === node.firstChild ? selected.startOffset : 0;
    const end =
      selected.endContainer === node.firstChild
        ? selected.endOffset
        : undefined;
    return [node.textContent?.slice(start, end) ?? ""];
  });
  const value = pieces.join("\n");
  if (value) {
    return { value, paragraph: Number(paragraph.dataset.paragraph) };
  }
}

function restore(
  scroller: HTMLElement,
  paragraphs: HTMLElement[],
  position: Article["position"],
  revision: number,
  p?: string
) {
  if (p !== undefined) {
    paragraphs[Number(p)]?.scrollIntoView({ block: "start" });
    return;
  }
  if (position?.revision !== revision) {
    return;
  }
  const element = paragraphs[position.paragraph];
  if (!element) {
    return;
  }
  element.scrollIntoView({ block: "start" });
  if (!position.offset || !element.firstChild) {
    return;
  }
  const range = document.createRange();
  range.setStart(
    element.firstChild,
    Math.min(position.offset, element.firstChild.textContent?.length ?? 0)
  );
  range.collapse(true);
  scroller.scrollTop +=
    range.getBoundingClientRect().top - element.getBoundingClientRect().top;
}
function characterOffset(node: HTMLElement, top: number) {
  // Store a character offset rather than a pixel delta, so a change in column width is harmless.
  let offset = 0;
  if (!node.firstChild || node.getBoundingClientRect().top >= top) {
    return offset;
  }
  const range = document.createRange();
  let hi = node.firstChild.textContent?.length ?? 0;
  while (offset < hi) {
    const mid = Math.floor((hi + offset) / 2);
    range.setStart(node.firstChild, mid);
    range.collapse(true);
    if (range.getBoundingClientRect().bottom < top) {
      offset = mid + 1;
    } else {
      hi = mid;
    }
  }
  return offset;
}
function useReadingPosition(article: Article, p?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const initial = useRef(article.position);
  const { id, revision } = article;
  const currentVersion = useEffectEvent(() => article.version);
  useEffect(() => {
    const scroller = ref.current;
    if (!scroller) {
      return;
    }
    const paragraphs = [
      ...scroller.querySelectorAll<HTMLElement>("[data-paragraph]"),
    ];
    restore(scroller, paragraphs, initial.current, revision, p);
    let timeout: number | undefined;
    const save = () => {
      timeout = undefined;
      const { top } = scroller.getBoundingClientRect();
      const index = paragraphs.findIndex(
        (node) => node.getBoundingClientRect().bottom >= top
      );
      if (index === -1) {
        return;
      }
      const node = paragraphs[index];
      const offset = characterOffset(node, top);
      void enqueue({
        id: crypto.randomUUID(),
        field: "position",
        target: id,
        base: currentVersion(),
        value: { revision, paragraph: index, offset },
      });
    };
    const onScroll = () => {
      clearTimeout(timeout);
      timeout = window.setTimeout(save, 800);
    };
    scroller.addEventListener("scroll", onScroll);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (timeout) {
        clearTimeout(timeout);
        save();
      }
    };
  }, [id, revision, p]);
  return ref;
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
  const { open, place } = useReader();
  const ref = useReadingPosition(article, place.p);
  const picked = useRef<ReturnType<typeof selection>>(undefined);
  const url = safeUrl(article.url);
  const grab = () => {
    picked.current = selection(ref.current);
  };
  const ask = () =>
    open({ kind: "chat", article, selection: picked.current?.value });
  const write = () => {
    const citation = citationFor(
      article,
      picked.current?.paragraph ??
        (article.position?.revision === article.revision
          ? article.position.paragraph
          : 0)
    );
    const quote = picked.current?.value;
    if (quote && article.paragraphs[citation.paragraph].includes(quote)) {
      citation.quote = quote.slice(0, 240);
    }
    open({
      kind: "wiki",
      citations: citation.quote ? [citation] : [],
      text: quote || "",
    });
  };
  const move = (
    <>
      <IconButton
        label="前の記事（K）"
        disabled={!prev}
        onClick={() => step(-1)}
      >
        <ChevronUp />
      </IconButton>
      <IconButton
        label="次の記事（J）"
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
        <IconButton
          label={article.read ? "未読に戻す（M）" : "既読にする（M）"}
          aria-pressed={!article.read}
          onClick={() => enqueue(op(article, "read", !article.read))}
        >
          {article.read ? <Circle /> : <Circle fill="currentColor" />}
        </IconButton>
        <IconButton
          label={article.saved ? "保存を解除（S）" : "あとで読む（S）"}
          aria-pressed={article.saved}
          onClick={() => enqueue(op(article, "saved", !article.saved))}
        >
          <Bookmark fill={article.saved ? "currentColor" : "none"} />
        </IconButton>
        <IconButton label="Wiki に保存" onPointerDown={grab} onClick={write}>
          <BookOpen />
        </IconButton>
        <IconButton label="この記事に質問" onPointerDown={grab} onClick={ask}>
          <MessageCircle />
        </IconButton>
        <IconButton
          label="記事の操作"
          onClick={() => open({ kind: "article", article })}
        >
          <Ellipsis />
        </IconButton>
      </div>
      <div className="paper" ref={ref}>
        <article className="story">
          {article.revision !== latest && (
            <div className="notice">
              第{article.revision}版を表示中{" "}
              <button type="button" onClick={onLatest}>
                最新版を開く
              </button>
            </div>
          )}
          <Byline article={article} />
          <Copy article={article} p={place.p} />
          <Tags tags={article.tags} />

          <footer>
            {url && (
              <a href={url} target="_blank" rel="noreferrer">
                原文を読む <ExternalLink />
              </a>
            )}
            <Action onClick={() => open({ kind: "taste", article })}>
              <Check />
              関心を調整
            </Action>
            <Action onPointerDown={grab} onClick={write}>
              <BookOpen />
              Wiki に保存
            </Action>
          </footer>
          <OtherSources article={article} />
        </article>
      </div>
      <div className="bottom-nav single">{move}</div>
    </>
  );
}

function Byline({ article }: { article: Article }) {
  const { navigate, open } = useReader();
  return (
    <div className="byline">
      <Stamp id={article.sourceId} />
      <button
        type="button"
        className="source-name one-line"
        title={article.source}
        onClick={() => navigate({ view: "source", filter: article.sourceId })}
      >
        {title(article.source)}
      </button>
      <time>{dateLabel(article.published)}</time>
      <span className="grow" />
      <span className="rating">
        <IconButton
          label={
            article.level === "star"
              ? "スターを外す（F）"
              : "スターを付ける（F）"
          }
          starred={article.level === "star"}
          onClick={() =>
            enqueue(
              op(article, "manual", article.level === "star" ? "off" : "star")
            )
          }
        >
          <Star fill={article.level === "star" ? "currentColor" : "none"} />
        </IconButton>
        <IconButton
          label="関心を調整（R）"
          onClick={() => open({ kind: "taste", article })}
        >
          <SlidersHorizontal />
        </IconButton>
      </span>
    </div>
  );
}

function Tags({ tags }: { tags: string[] }) {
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

function Copy({ article, p }: { article: Article; p?: string }) {
  return (
    <>
      <h1 dir="auto" className={article.level === "highlight" ? "marked" : ""}>
        {title(article.title)
          .split(/(?<=、)/u)
          .map((part, index) => (
            <span className="phrase" key={index}>
              {part}
            </span>
          ))}
      </h1>
      <SafeImage
        target={`article/${encodeURIComponent(article.id)}`}
        className="hero"
        url={article.image}
      />
      {article.paragraphs.map((body, index) => (
        <p
          key={index}
          data-paragraph={index}
          dir="auto"
          className={String(index) === p ? "cited" : ""}
        >
          {body}
        </p>
      ))}
      {!article.paragraphs.length && (
        <Blank title="配信元から本文が届いていません。" />
      )}
    </>
  );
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
