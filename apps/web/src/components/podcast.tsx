import {
  Highlighter,
  Sparkles,
  Headphones,
  CirclePlay,
  AudioLines,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useSyncExternalStore, useRef } from "react";

import { Select } from "@/components/ui/select";

import { op, safeUrl } from "../lib/library";
import type { Article } from "../lib/library";
import { enqueue } from "../lib/session";
import { useReader, useDisclosure } from "../lib/view";
import { SafeImage } from "./common";
import { NoteText } from "./episode-notes";
import { useArticleRefresh } from "./later";
import { Transport, useTransport, usePlayback, timeLabel } from "./playback";

interface Props {
  article: Article;
  episode: NonNullable<Article["episode"]>;
}
export function TranscriptCue({
  article,
  index,
  seconds,
  translation,
}: {
  article: Article;
  index: number;
  seconds: number;
  translation?: string;
}) {
  const { notify, preview } = useReader();
  const player = usePlayback();
  const end = article.episode?.starts?.[index + 1] ?? Infinity;
  // Subscribe to the active interval, not the whole playback clock.
  const active = useSyncExternalStore(player.subscribe, () => {
    if (!player.owns(article)) {
      return false;
    }
    const position = player.position(article);
    return position >= seconds && position < end;
  });
  const Icon = active ? AudioLines : CirclePlay;
  const time = timeLabel(seconds);
  return (
    <div className="cue-actions" data-cue={index}>
      <button
        type="button"
        className="playback-time"
        aria-current={active ? "time" : undefined}
        onClick={() => player.play(article, seconds)}
      >
        <Icon size={17} />
        {time}
      </button>
      <button
        type="button"
        className="cue-highlight"
        disabled={preview}
        aria-label={`${time} をハイライト`}
        onClick={() => {
          void saveCue(article, index, seconds, translation).then(() =>
            notify("ハイライトに保存しました")
          );
        }}
      >
        <Highlighter size={17} />
      </button>
    </div>
  );
}

function saveCue(
  article: Article,
  paragraph: number,
  seconds: number,
  translation?: string
) {
  return enqueue(
    op(article, {
      field: "annotation",
      value: {
        id: crypto.randomUUID(),
        revision: article.revision,
        paragraph,
        start: 0,
        quote: (translation ?? article.paragraphs[paragraph]).slice(0, 4000),
        note: "",
        tags: ["クリップ"],
        seconds,
        translation,
      },
    })
  );
}

export function PodcastPlayer({ article, episode }: Props) {
  const { notify, open, preview } = useReader();
  const url = safeUrl(episode.audio);
  const player = useTransport();
  const list = useRef<HTMLDetailsElement>(null);
  const disclosure = useDisclosure(article, "chapters");
  const chapters = chapterList(article);
  const elapsed = player.position(article);
  const index = chapters.findLastIndex((chapter) => chapter.start <= elapsed);
  function browse() {
    if (list.current) {
      list.current.open = true;
      const active = list.current.querySelector<HTMLElement>(
        '[aria-current="time"]'
      );
      (active ?? list.current.querySelector("summary"))?.focus();
      list.current.scrollIntoView({ block: "nearest" });
    }
  }
  const position = () => player.position(article);
  const duration = player.length(article);
  const current = () =>
    Math.max(0, episode.starts?.findLastIndex((t) => t <= position()) ?? 0);
  if (!url?.startsWith("https:")) {
    return <h1 dir="auto">{article.title}</h1>;
  }
  function clip() {
    void saveCue(article, current(), position()).then(() =>
      notify("ハイライトに保存しました")
    );
  }
  return (
    <section className="listen" aria-label="ポッドキャスト">
      <div className="listen-art">
        <SafeImage
          target={`article/${encodeURIComponent(article.id)}`}
          url={article.image}
          fallback={<Headphones size={52} strokeWidth={1.25} />}
        />
      </div>
      <h1 dir="auto">{article.title}</h1>
      <div className="listen-show">{article.source}</div>
      <ChapterNavigation
        chapters={chapters}
        index={index}
        browse={browse}
        seek={(second) => player.play(article, second)}
      />
      <input
        aria-label="再生位置"
        type="range"
        min="0"
        max={duration || 1}
        value={duration ? Math.min(duration, position()) : 0}
        aria-valuetext={timeLabel(position())}
        disabled={!duration}
        onChange={(e) => player.play(article, Number(e.target.value))}
      />
      <div className="listen-clock">
        <span>{timeLabel(position())}</span>
        <span>
          {duration
            ? `−${timeLabel(Math.max(0, duration - position()))}`
            : "–:––"}
        </span>
      </div>
      <Transport article={article} />
      <div className="listen-actions">
        <Select
          aria-label="再生速度"
          value={player.speed}
          onChange={(e) => player.setRate(Number(e.target.value))}
        >
          {[0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
            <option key={r} value={r}>
              {r}×
            </option>
          ))}
        </Select>
        <button
          type="button"
          disabled={preview || !article.paragraphs.length}
          onClick={clip}
        >
          <Highlighter size={16} />
          クリップ
        </button>
        {episode.starts?.length ? (
          <button
            type="button"
            onClick={() =>
              open({
                kind: "chat",
                article,
                paragraph: current(),
                selection: article.paragraphs[current()],
              })
            }
          >
            <Sparkles size={16} />
            ここを質問
          </button>
        ) : null}
      </div>
      <SpeechAction article={article} />
      {chapters.length > 0 && (
        <details {...disclosure} ref={list} className="chapters">
          <summary>チャプター</summary>
          {chapters.map((chapter, n) => (
            <button
              type="button"
              key={chapter.start + chapter.title}
              aria-current={index === n ? "time" : undefined}
              onClick={() => player.play(article, chapter.start)}
            >
              <span>{timeLabel(chapter.start)}</span>
              <span>{chapter.title}</span>
              {index === n && <AudioLines size={16} />}
            </button>
          ))}
        </details>
      )}
      <EpisodeIndex article={article} episode={episode} />
    </section>
  );
}
function chapterList(article: Article) {
  return (
    article.episode?.chapters ??
    (article.rss ?? article.reading?.brief)?.chapters ??
    []
  );
}
function ChapterNavigation({
  chapters,
  index,
  browse,
  seek,
}: {
  chapters: ReturnType<typeof chapterList>;
  index: number;
  browse: () => void;
  seek: (second: number) => void;
}) {
  if (!chapters.length) {
    return null;
  }
  const current = chapters[index];
  return (
    <div className="chapter-nav">
      <button
        type="button"
        aria-label="前のチャプター"
        disabled={index < 1}
        onClick={() => seek(chapters[index - 1].start)}
      >
        <ChevronLeft size={20} />
      </button>
      <button
        type="button"
        className="chapter-current"
        aria-label="チャプター一覧を開く"
        onClick={browse}
        title={current?.title}
      >
        <small>
          {index < 0
            ? `全 ${chapters.length} 章`
            : `${index + 1} / ${chapters.length}`}
        </small>
        <span>{current?.title ?? "チャプター"}</span>
      </button>
      <button
        type="button"
        aria-label="次のチャプター"
        disabled={index + 1 >= chapters.length}
        onClick={() => seek(chapters[index + 1].start)}
      >
        <ChevronRight size={20} />
      </button>
    </div>
  );
}
function EpisodeIndex({ article, episode }: Props) {
  const description = useDisclosure(article, "description");
  const brief = article.rss ?? article.reading?.brief;
  return (
    <>
      <Clips article={article} />
      {episode.description && (
        <details {...description}>
          <summary>番組説明</summary>
          <div className="episode-notes">
            <NoteText article={article} text={episode.description} index={0} />
          </div>
        </details>
      )}
      <People brief={brief} />
    </>
  );
}

function Clips({ article }: Pick<Props, "article">) {
  const clips = useDisclosure(article, "clips");
  const player = usePlayback();
  if (!article.highlights?.some((h) => h.seconds !== undefined)) {
    return null;
  }
  return (
    <details {...clips}>
      <summary>クリップ</summary>
      {article.highlights.map(
        (h) =>
          h.seconds !== undefined && (
            <button
              type="button"
              key={h.id}
              onClick={() => player.play(article, h.seconds ?? 0)}
            >
              {timeLabel(h.seconds)}　{h.note || h.quote}
            </button>
          )
      )}
    </details>
  );
}
function People({ brief }: { brief: Article["rss"] }) {
  return (
    <>
      {brief?.guests?.length ? (
        <div>ゲスト　{brief.guests.join("、")}</div>
      ) : null}
      {brief?.books?.length ? (
        <div>紹介された本　{brief.books.join("、")}</div>
      ) : null}
    </>
  );
}

function processingSpeech(article: Article) {
  return article.speech === "queued" || article.speech === "running";
}
function speechProgress(elapsed?: number, duration?: number) {
  if (elapsed === undefined) {
    return "書き起こしを準備中";
  }
  const total = duration ? ` / ${timeLabel(duration)}` : "";
  return `書き起こし中　${timeLabel(elapsed)}${total}`;
}
function speechLabel({ article, episode }: Props, fetching: boolean) {
  const elapsed = article.speechSeconds;
  if (processingSpeech(article)) {
    return speechProgress(elapsed, episode.duration);
  }
  if (fetching) {
    return "書き起こしを取得中";
  }
  if (article.speech === "failed" && elapsed !== undefined) {
    return `${timeLabel(elapsed)} から再開`;
  }
  return episode.transcriptUrl ? "書き起こしを取得" : "音声を書き起こす";
}
function SpeechAction({ article }: { article: Article }) {
  const { episode } = article;
  const { refresh, disabled, notice } = useArticleRefresh(article);
  const busy = processingSpeech(article);
  if (!episode) {
    return null;
  }
  const fetching = ["queued", "fetching"].includes(article.content ?? "");
  return (
    <>
      {!episode.starts && (
        <button
          type="button"
          disabled={busy || disabled || fetching}
          onClick={() => refresh("transcribe")}
        >
          {speechLabel({ article, episode }, fetching)}
        </button>
      )}
      {article.speech === "failed" && <p>書き起こしを取得できませんでした。</p>}
      {notice}
    </>
  );
}
