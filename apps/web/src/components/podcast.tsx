import { Highlighter, Sparkles, Headphones } from "lucide-react";

import { op, safeUrl } from "../lib/library";
import type { Article } from "../lib/library";
import { enqueue } from "../lib/session";
import { useReader } from "../lib/view";
import { SafeImage } from "./common";
import { useArticleRefresh } from "./later";
import { Transport, useTransport, usePlayback, timeLabel } from "./playback";

interface Props {
  article: Article;
  episode: NonNullable<Article["episode"]>;
}
export function PodcastPlayer({ article, episode }: Props) {
  const { notify, open, preview } = useReader();
  const url = safeUrl(episode.audio);
  const player = useTransport();
  const position = () => player.position(article);
  const duration = player.length(article);
  const current = () =>
    Math.max(0, episode.starts?.findLastIndex((t) => t <= position()) ?? 0);
  if (!url?.startsWith("https:")) {
    return <h1 dir="auto">{article.title}</h1>;
  }
  function clip() {
    const paragraph = current();
    const seconds = position();
    void enqueue(
      op(article, {
        field: "annotation",
        value: {
          id: crypto.randomUUID(),
          revision: article.revision,
          paragraph,
          start: 0,
          quote: article.paragraphs[paragraph].slice(0, 4000),
          note: "",
          tags: ["クリップ"],
          seconds,
        },
      })
    ).then(() => notify(`${timeLabel(seconds)} を保存しました`));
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
        <select
          aria-label="再生速度"
          value={player.speed}
          onChange={(e) => player.setRate(Number(e.target.value))}
        >
          {[0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
            <option key={r} value={r}>
              {r}×
            </option>
          ))}
        </select>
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
      <EpisodeIndex article={article} episode={episode} />
    </section>
  );
}
function EpisodeIndex({ article, episode }: Props) {
  const player = usePlayback();
  const brief = article.rss ?? article.reading?.brief;
  const chapters = episode.chapters ?? brief?.chapters ?? [];
  return (
    <>
      {chapters.length > 0 && (
        <details>
          <summary>チャプター</summary>
          {chapters.map((c) => (
            <button
              type="button"
              key={c.start + c.title}
              onClick={() => player.play(article, c.start)}
            >
              {timeLabel(c.start)}　{c.title}
            </button>
          ))}
        </details>
      )}
      <Clips article={article} />
      {episode.description && (
        <details>
          <summary>番組説明</summary>
          {episode.description}
        </details>
      )}
      <People brief={brief} />
    </>
  );
}

function Clips({ article }: Pick<Props, "article">) {
  const player = usePlayback();
  if (!article.highlights?.some((h) => h.seconds !== undefined)) {
    return null;
  }
  return (
    <details>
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
function SpeechAction({ article }: { article: Article }) {
  const { episode } = article;
  const { refresh, disabled, notice } = useArticleRefresh(article);
  const busy = processingSpeech(article);
  if (!episode) {
    return null;
  }
  const label = episode.transcriptUrl ? "書き起こしを取得" : "音声を書き起こす";
  return (
    <>
      {!episode.starts && (
        <button
          type="button"
          disabled={
            busy ||
            disabled ||
            ["queued", "fetching"].includes(article.content ?? "")
          }
          onClick={() => refresh("transcribe")}
        >
          {busy ? "書き起こし中…" : label}
        </button>
      )}
      {article.speech === "failed" && <p>書き起こしを取得できませんでした。</p>}
      {notice}
    </>
  );
}
