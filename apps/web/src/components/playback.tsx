import { useMediaQuery } from "@mantine/hooks";
import { Pause, Play, X, RotateCcw, RotateCw } from "lucide-react";
import {
  createContext,
  useContext,
  useRef,
  useMemo,
  useEffect,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";

import { op, safeUrl } from "../lib/library";
import type { Article } from "../lib/library";
import { enqueue, sync } from "../lib/session";
import { useReader } from "../lib/view";

const part = (i: number) => String(i).padStart(2, "0");
export function timeLabel(seconds: number) {
  const n = Math.floor(seconds);
  const minutes = Math.floor(n / 60);
  const prefix =
    minutes >= 60 ? [Math.floor(minutes / 60), part(minutes % 60)] : [minutes];
  return [...prefix, part(n % 60)].join(":");
}

// The player lives for the lifetime of the paired workspace. Only the controls
// subscribe to its clock, so a tick never re-renders the transcript.
class Playback {
  el: HTMLAudioElement | null = null;
  article?: Article;
  private last = 0;
  private saving?: Promise<void>;
  private target?: number;
  private seek(second: number) {
    const { el } = this;
    if (!el) {
      return;
    }
    this.target = second;
    el.currentTime = second;
  }
  checkSeek() {
    const { el, target } = this;
    if (!el || target === undefined || el.seeking) {
      return true;
    }
    if (Math.abs(el.currentTime - target) < 2) {
      this.target = undefined;
      return true;
    }
    return false;
  }
  speed = 1;
  private version = 0;
  private listeners = new Set<() => void>();
  private readonly preview: boolean;
  constructor(preview: boolean) {
    this.preview = preview;
  }
  attach(el: HTMLAudioElement | null) {
    this.el = el;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.version;
  emit = () => {
    this.version += 1;
    for (const fn of this.listeners) {
      fn();
    }
  };
  owns(a: Article) {
    return (
      this.article?.id === a.id &&
      this.article.episode?.audio === a.episode?.audio
    );
  }
  position(a: Article) {
    const { el } = this;
    if (this.owns(a)) {
      return el?.readyState ? Math.floor(el.currentTime) : this.last;
    }
    return a.played ?? 0;
  }
  length(a: Article) {
    const n = this.el?.duration;
    return this.owns(a) && n && Number.isFinite(n)
      ? Math.ceil(n)
      : (a.episode?.duration ?? 0);
  }
  isPlaying(a: Article) {
    return this.owns(a) && !!this.el && !this.el.paused;
  }
  receive(a?: Article) {
    if (!this.article) {
      return;
    }
    if (!a || !this.owns(a)) {
      this.stop();
      return;
    }
    this.article = a;
    const at = a.played ?? 0;
    if (!this.saving && this.el?.paused && this.last !== at) {
      this.last = at;
      this.seek(at);
      this.emit();
    }
  }
  private shouldSave(at: number, force: boolean) {
    return (
      Number.isFinite(at) &&
      at >= 0 &&
      at <= 604_800 &&
      at !== this.last &&
      (force || Math.abs(this.last - at) >= 30)
    );
  }
  save(force: boolean) {
    const { el } = this;
    const a = this.article;
    if (!a || !el?.readyState || el.seeking || !this.checkSeek()) {
      return;
    }
    const at = el.ended ? 0 : Math.floor(el.currentTime);
    if (!this.shouldSave(at, force)) {
      return;
    }
    this.last = at;
    if (!this.preview) {
      // Do not seek a paused element back to an older snapshot while the
      // IndexedDB transaction for its latest checkpoint is still pending.
      const saving = enqueue(op(a, { field: "played", value: at }));
      this.saving = saving;
      void saving.finally(() => {
        if (this.saving === saving) {
          this.saving = undefined;
        }
      });
    }
  }
  stop() {
    this.save(true);
    this.article = undefined;
    this.saving = undefined;
    if (this.el) {
      this.el.pause();
      this.el.removeAttribute("src");
      this.el.load();
    }
    this.emit();
  }
  setRate(speed: number) {
    this.speed = speed;
    if (this.el) {
      this.el.playbackRate = speed;
    }
    this.emit();
  }
  play(a: Article, second?: number) {
    const { el } = this;
    const url = safeUrl(a.episode?.audio);
    if (!el || !url?.startsWith("https:")) {
      return;
    }
    if (!this.owns(a)) {
      this.save(true);
      this.saving = undefined;
      this.article = a;
      this.last = a.played ?? 0;
      el.src = url;
      this.seek(this.last);
    }
    if (second !== undefined) {
      const value = Math.max(0, Math.min(second, this.length(a) || 604_800));
      this.seek(value);
    } else if (el.ended) {
      this.seek(0);
    }
    el.playbackRate = this.speed;
    void el.play().catch(() => this.emit());
    this.emit();
  }
  toggle(a: Article) {
    if (this.isPlaying(a)) {
      this.el?.pause();
      this.save(true);
    } else {
      this.play(a);
    }
  }
}

const AudioContext = createContext<Playback | null>(null);
export function usePlayback() {
  const p = useContext(AudioContext);
  if (!p) {
    throw new Error("Missing audio workspace");
  }
  return p;
}
export function useTransport() {
  const player = usePlayback();
  useSyncExternalStore(player.subscribe, player.snapshot, player.snapshot);
  return player;
}
export function AudioWorkspace({ children }: { children: ReactNode }) {
  const { articlesById, preview, notify } = useReader();
  const player = useMemo(() => new Playback(Boolean(preview)), [preview]);
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    player.attach(ref.current);
    const save = () => player.save(true);
    const visible = () => {
      if (document.hidden) {
        save();
      } else if (!preview) {
        void sync();
      }
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pagehide", save);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pagehide", save);
      player.stop();
      player.attach(null);
    };
  }, [player, preview]);
  useEffect(() => {
    if (player.article) {
      player.receive(articlesById.get(player.article.id));
    }
  }, [articlesById, player]);
  return (
    <AudioContext value={player}>
      <audio
        ref={ref}
        preload="none"
        onPlay={() => player.emit()}
        onPlaying={() => {
          if (!player.checkSeek()) {
            notify(
              "この配信元では指定した位置から再生できません。保存位置は保持します。"
            );
          }
        }}
        onPause={() => {
          player.save(true);
          player.emit();
        }}
        onEnded={() => {
          player.save(true);
          player.emit();
        }}
        onTimeUpdate={() => {
          player.save(false);
          player.emit();
        }}
        onDurationChange={() => player.emit()}
        onError={() => {
          if (player.article) {
            notify("音声を再生できませんでした");
          }
          player.emit();
        }}
      >
        <track kind="captions" label="書き起こし" />
      </audio>
      {children}
      <MiniPlayer />
    </AudioContext>
  );
}
export function Transport({ article }: { article: Article }) {
  const player = useTransport();
  const pause = player.isPlaying(article);
  const skip = (offset: number) => {
    const Icon = offset < 0 ? RotateCcw : RotateCw;
    return (
      <button
        type="button"
        aria-label={offset < 0 ? "10秒戻る" : "30秒進む"}
        className="skip-time"
        onClick={() => player.play(article, player.position(article) + offset)}
      >
        <Icon size={34} strokeWidth={1.6} />
        <span>{Math.abs(offset)}</span>
      </button>
    );
  };
  return (
    <div className="transport">
      {skip(-10)}
      <button
        type="button"
        className="listen-play"
        aria-label={pause ? "一時停止" : "再生"}
        onClick={() => player.toggle(article)}
      >
        {pause ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </button>
      {skip(30)}
    </div>
  );
}
function MiniPlayer() {
  const p = useTransport();
  const { place, navigate, active } = useReader();
  const a = p.article;
  const narrow = useMediaQuery("(max-width: 679px)");
  if (!a || (active?.id === a.id && (!narrow || place.item === a.id))) {
    return null;
  }
  return (
    <section className="mini-player" aria-label="ミニプレーヤー">
      <button
        type="button"
        className="mini-return"
        onClick={() => navigate({ view: "all", item: a.id })}
      >
        <strong>{a.title}</strong>
        <small>{timeLabel(p.position(a))}</small>
      </button>
      <Transport article={a} />
      <button type="button" aria-label="再生を終了" onClick={() => p.stop()}>
        <X size={18} />
      </button>
    </section>
  );
}
