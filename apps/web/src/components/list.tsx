import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Bookmark,
  BookOpen,
  Headphones,
  ListChecks,
  Highlighter,
  PanelLeft,
  Plus,
  Search,
  Star,
} from "lucide-react";
import type { CSSProperties } from "react";
import { useEffect, useRef } from "react";

import { dateLabel, title } from "../lib/library";
import type { Article } from "../lib/library";
import { useReader, viewTitle } from "../lib/view";
import { Blank, SafeImage, Stamp } from "./common";
import { LaterBar } from "./later";
import { timeLabel } from "./playback";
import { SwipeEntry } from "./swipe-entry";
import { Action, IconButton } from "./ui/controls";

export function ArticleMeta({ article }: { article: Article }) {
  return (
    <span className="by">
      <Stamp id={article.sourceId} />
      <span dir="auto" className="feed-title" title={article.source}>
        {title(article.source)}
      </span>
      {article.level === "star" && (
        <Star aria-label="スター" className="star" />
      )}
      {article.level === "highlight" && (
        <Highlighter aria-label="強調" className="highlight" />
      )}
      {article.saved && <Bookmark aria-label="保存済み" fill="currentColor" />}
      {article.reading?.score !== undefined && (
        <small className="later-label" title="自動で追加">
          {article.reading.score}点
        </small>
      )}
      <time title={dateLabel(article.published)}>
        {dateLabel(article.published, true)}
      </time>
    </span>
  );
}

// Keep one complete sentence. A long unbroken paragraph is a poor list preview.
const sentences = new Intl.Segmenter("ja", { granularity: "sentence" });
function excerpt(text = "") {
  const lead = text.trimStart().slice(0, 161);
  const first = sentences.segment(lead).containing(0)?.segment.trim();
  return first && first.length <= 160 ? first : undefined;
}

function entrySummary(article: Article) {
  return article.saveNote
    ? `メモ · ${article.saveNote}`
    : excerpt(
        article.rss?.summary ??
          article.reading?.brief?.summary ??
          article.paragraphs[0]
      );
}
function episodeStatus(article: Article) {
  if (article.played) {
    return `${timeLabel(article.played)} から再開`;
  }
  return article.episode?.duration
    ? timeLabel(article.episode.duration)
    : "ポッドキャスト";
}
export function Entry({
  article,
  selected,
  onClick,
}: {
  article: Article;
  selected: boolean;
  onClick: () => void;
}) {
  const summary = article.episode
    ? episodeStatus(article)
    : entrySummary(article);
  return (
    <button
      type="button"
      className="entry"
      title={article.title}
      aria-current={selected ? "true" : undefined}
      data-unread={!article.read}
      onClick={onClick}
    >
      <ArticleMeta article={article} />
      <span className="extract">
        <SafeImage
          target={`article/${encodeURIComponent(article.id)}`}
          url={article.image}
        />
        <strong dir="auto">{title(article.title)}</strong>
        {summary && (
          <span className="preview-lines">
            <span dir="auto" className="summary">
              {article.episode && <Headphones size={14} />} {summary}
            </span>
          </span>
        )}
      </span>
    </button>
  );
}
export function ArticleList({
  current,
  select,
}: {
  current?: string;
  select: (row: Article) => void;
}) {
  const { open, place, library, results, navigate } = useReader();
  const { view, filter } = place;
  const wiki = view === "wiki";
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: results.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 154,
    overscan: 5,
    getItemKey: (index) => results[index].id,
  });
  const name = viewTitle(library, place);
  const issue =
    view === "issue" ? library.issues.find((item) => item.id === filter) : null;
  const index = results.findIndex((item) => item.id === current);
  useEffect(() => {
    if (index !== -1) {
      virtual.scrollToIndex(index, { align: "auto" });
    }
  }, [index, virtual, view, filter]);
  return (
    <section className="library-list" aria-label="見出し">
      <header>
        <IconButton
          label="メニュー"
          visibility="compact"
          onClick={() => open({ kind: "menu" })}
        >
          <PanelLeft />
        </IconButton>
        <h2 title={name}>{title(name)}</h2>
        <small>
          {(wiki ? library.pages.length : results.length).toLocaleString(
            "ja-JP"
          )}
        </small>
        <IconButton
          label="記事を検索"
          shortcut="search"
          onClick={() => open({ kind: "search" })}
        >
          <Search />
        </IconButton>
        {wiki ? (
          <IconButton
            label="Wiki の新規ページ"
            onClick={() => open({ kind: "wiki" })}
          >
            <Plus />
          </IconButton>
        ) : (
          <IconButton
            label="一覧の操作"
            onClick={() => open({ kind: "batch" })}
          >
            <ListChecks />
          </IconButton>
        )}
      </header>
      {view === "saved" && <LaterBar />}
      {issue?.summary && (
        <details className="digest" open>
          <summary>{dateLabel(issue.at)}</summary>
          <p>{issue.summary}</p>
        </details>
      )}
      <div className="list-scroll" ref={scroll}>
        {wiki ? (
          library.pages.map((page) => (
            <button
              type="button"
              className="entry"
              title={page.title}
              key={page.id}
              aria-current={page.id === current ? "true" : undefined}
              onClick={() => navigate({ ...place, item: page.id })}
            >
              <span className="by">
                <BookOpen />
                Wiki · 第{page.version}版
              </span>
              <span className="extract">
                <strong>{title(page.title)}</strong>
                <span className="preview-lines">
                  <span className="summary">{excerpt(page.markdown)}</span>
                </span>
              </span>
            </button>
          ))
        ) : (
          <div
            className="virtual-list"
            style={
              { "--height": `${virtual.getTotalSize()}px` } as CSSProperties
            }
          >
            {virtual.getVirtualItems().map((row) => (
              <div
                className="virtual-row"
                key={row.key}
                data-index={row.index}
                ref={virtual.measureElement}
                style={{ "--start": `${row.start}px` } as CSSProperties}
              >
                <SwipeEntry article={results[row.index]}>
                  <Entry
                    article={results[row.index]}
                    selected={results[row.index].id === current}
                    onClick={() => select(results[row.index])}
                  />
                </SwipeEntry>
              </div>
            ))}
          </div>
        )}
        <EmptyList />
      </div>
    </section>
  );
}
function EmptyList() {
  const {
    open,
    library,
    results,
    navigate,
    place: { view },
  } = useReader();
  const wiki = view === "wiki";
  const fallback = view === "unread" ? "未読はありません" : "記事はありません";
  const empty = view === "saved" ? "あとで読むは空です" : fallback;
  return (
    <>
      {wiki && !library.pages.length && (
        <Blank title="まだページはありません">
          <Action onClick={() => open({ kind: "wiki" })}>ページを作る</Action>
        </Blank>
      )}
      {!wiki && !results.length && (
        <Blank title={view === "search" ? "一致する記事がありません" : empty}>
          {view === "all" ? (
            <Action onClick={() => open({ kind: "add" })}>購読を追加</Action>
          ) : (
            <Action onClick={() => navigate({ view: "all" })}>
              すべての記事へ
            </Action>
          )}
        </Blank>
      )}
    </>
  );
}
