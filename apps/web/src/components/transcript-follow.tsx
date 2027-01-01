import { AudioLines, ArrowUp } from "lucide-react";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";

import type { Article } from "../lib/library";
import { usePlayback } from "./playback";

const scrollKeys = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

function manualScroll(paper: HTMLElement, stop: () => void) {
  const events = new AbortController();
  const options = { signal: events.signal, passive: true };
  function interrupt(event: Event) {
    if (event.target instanceof Element && event.target.closest(".listen")) {
      return;
    }
    // Interrupt an in-progress smooth scroll before wheel/touch deltas land.
    paper.scrollTo({ top: paper.scrollTop, behavior: "instant" });
    stop();
  }
  paper.addEventListener("wheel", interrupt, options);
  paper.addEventListener("touchmove", interrupt, options);
  paper.addEventListener(
    "pointerdown",
    (e) => {
      if (
        e.target === paper ||
        (e.pointerType === "mouse" &&
          e.target instanceof Element &&
          e.target.closest(".passage"))
      ) {
        interrupt(e);
      }
    },
    options
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        scrollKeys.has(event.key) &&
        (event.target === document.body || paper.contains(event.target as Node))
      ) {
        interrupt(event);
      }
    },
    options
  );
  return () => events.abort();
}

function cueAt(starts: number[], second: number) {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (starts[mid] <= second) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo - 1;
}

function reveal(paper: HTMLElement, cue: HTMLElement) {
  const offset =
    cue.getBoundingClientRect().top - paper.getBoundingClientRect().top;
  const height = paper.clientHeight;
  if (!height || (offset >= 0 && offset < height * 0.42)) {
    return;
  }
  const distance = offset - height * 0.16;
  const jump =
    Math.abs(distance) > height * 1.5 ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  paper.scrollBy({ top: distance, behavior: jump ? "instant" : "smooth" });
}

// Only the active interval changes this component. No render of the full
// transcript on clock ticks, and no focus changes when the audio advances.
export function TranscriptFollow({
  article,
  root,
  linked,
}: {
  article: Article;
  root: RefObject<HTMLDivElement | null>;
  linked: boolean;
}) {
  const player = usePlayback();
  const starts = article.episode?.starts;
  const [manual, setManual] = useState(linked);
  const active = useSyncExternalStore(
    player.subscribe,
    () =>
      starts && player.isPlaying(article)
        ? cueAt(starts, player.position(article))
        : -1,
    () => -1
  );
  const following = !manual && active >= 0;
  useLayoutEffect(() => {
    const paper = root.current;
    if (!paper || !following) {
      return;
    }
    return manualScroll(paper, () => setManual(true));
  }, [following, root]);
  useLayoutEffect(() => {
    const paper = root.current;
    if (!paper || !following) {
      return;
    }
    const cue = paper.querySelector<HTMLElement>(`[data-cue="${active}"]`);
    if (!cue) {
      return;
    }
    paper.classList.add("following-audio");
    const observer = new ResizeObserver(() => reveal(paper, cue));
    observer.observe(paper);
    observer.observe(cue.closest(".episode-notes") ?? cue);
    return () => {
      observer.disconnect();
      paper.classList.remove("following-audio");
    };
  }, [active, following, root]);
  if (active < 0) {
    return null;
  }
  if (manual) {
    return (
      <button
        className="follow-transcript"
        type="button"
        aria-label="再生位置に戻る"
        onClick={() => setManual(false)}
      >
        <AudioLines size={16} />
        <span>再生位置に戻る</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className="follow-transcript show-player"
      aria-label="プレーヤーへ"
      onClick={() => {
        setManual(true);
        root.current?.scrollTo({ top: 0 });
      }}
    >
      <ArrowUp size={16} />
      <span>プレーヤーへ</span>
    </button>
  );
}
