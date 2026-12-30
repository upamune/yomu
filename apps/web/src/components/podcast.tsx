import { Highlighter, Sparkles } from "lucide-react";
import { useRef, useEffect } from "react";
import type { RefObject } from "react";

import { op, safeUrl } from "../lib/library";
import type { Article } from "../lib/library";
import { enqueue } from "../lib/session";
import { useReader } from "../lib/view";
import { useArticleRefresh } from "./later";

export function timeLabel(n: number) {
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
export function playAt(player: HTMLAudioElement | null, seconds: number) {
  if (!player) {
    return;
  }
  player.currentTime = Math.max(0, seconds);
  void player.play().catch(() => player.pause());
}
interface Props {
  article: Article;
  episode: NonNullable<Article["episode"]>;
  audio: RefObject<HTMLAudioElement | null>;
}
export function PodcastPlayer({ article, episode, audio }: Props) {
  const { notify, open, preview } = useReader();
  const url = safeUrl(episode.audio);
  const { restore, checkpoint, position, current } = useAudioProgress({
    article,
    episode,
    audio,
  });
  if (!url?.startsWith("https:")) {
    return null;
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
      <audio
        aria-label={article.title}
        ref={audio}
        controls
        preload="none"
        src={url}
        onPlay={(e) => restore(e.currentTarget)}
        onPause={(e) => checkpoint(e.currentTarget, true)}
        onEnded={(e) => checkpoint(e.currentTarget, true)}
        onTimeUpdate={(e) => checkpoint(e.currentTarget, false)}
        onError={() => notify("音声を再生できませんでした")}
      >
        <track kind="captions" label="書き起こし" />
      </audio>
      <div className="listen-actions">
        <button
          type="button"
          onClick={() => playAt(audio.current, position() - 10)}
        >
          10秒戻る
        </button>
        <button
          type="button"
          onClick={() => playAt(audio.current, position() + 30)}
        >
          30秒進む
        </button>
        <select
          aria-label="再生速度"
          defaultValue="1"
          onChange={(e) => {
            if (audio.current) {
              audio.current.playbackRate = Number(e.target.value);
            }
          }}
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
        <SpeechAction article={article} />
      </div>{" "}
      <EpisodeIndex article={article} episode={episode} audio={audio} />
    </section>
  );
}
function EpisodeIndex({ article, episode, audio }: Props) {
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
              onClick={() => playAt(audio.current, c.start)}
            >
              {timeLabel(c.start)}　{c.title}
            </button>
          ))}
        </details>
      )}
      <Clips article={article} audio={audio} />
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

function useAudioProgress({ article, episode, audio }: Props) {
  const { preview } = useReader();
  const resume = useRef(article.played ?? 0);
  const saved = useRef(article.played ?? 0);
  const now = () =>
    Math.min(604_800, Math.max(0, Math.floor(audio.current?.currentTime ?? 0)));
  function position() {
    return audio.current?.readyState ? now() : resume.current;
  }
  const current = () =>
    Math.max(0, episode.starts?.findLastIndex((n) => n <= position()) ?? 0);
  const checkpoint = (el: HTMLAudioElement, force: boolean) => {
    const value = el.ended ? 0 : Math.floor(el.currentTime);
    if (
      preview ||
      !el.readyState ||
      value < 0 ||
      value > 604_800 ||
      saved.current === value ||
      (!force && Math.abs(saved.current - value) < 30)
    ) {
      return;
    }
    saved.current = value;
    void enqueue(op(article, { field: "played", value }));
  };
  function restore(el: HTMLAudioElement) {
    if (!el.currentTime && resume.current > 0) {
      el.currentTime = resume.current;
    }
    resume.current = 0;
  }
  const saveRef = useRef(checkpoint);
  useEffect(() => {
    saveRef.current = checkpoint;
  });
  useEffect(() => {
    const el = audio.current;
    if (!el) {
      return;
    }
    const leave = () => saveRef.current(el, true);
    window.addEventListener("pagehide", leave);
    return () => {
      leave();
      el.pause();
      window.removeEventListener("pagehide", leave);
    };
  }, [audio]);
  return { restore, checkpoint, position, current };
}
function Clips({ article, audio }: Pick<Props, "article" | "audio">) {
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
              onClick={() => playAt(audio.current, h.seconds ?? 0)}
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
