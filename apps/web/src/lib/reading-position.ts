import { useEffectEvent, useLayoutEffect, useRef } from "react";

import type { Article } from "./library";
import { enqueue } from "./session";

type Position = NonNullable<Article["position"]>;

function restore(
  scroller: HTMLElement,
  paragraphs: HTMLElement[],
  position: Position
) {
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
    range.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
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
// Paragraphs follow document order. Avoid walking the entire article on every scroll.
function visiblePosition(
  scroller: HTMLElement,
  paragraphs: HTMLElement[],
  revision: number
) {
  const { top } = scroller.getBoundingClientRect();
  let lo = 0;
  let hi = paragraphs.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (
      (
        paragraphs[mid].closest(".passage") ?? paragraphs[mid]
      ).getBoundingClientRect().bottom <= top
    ) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const node = paragraphs[lo];
  if (node) {
    return {
      revision,
      paragraph: lo,
      offset:
        node.dataset.translated === "true" ? 0 : characterOffset(node, top),
    };
  }
}

function trackPosition(
  scroller: HTMLElement,
  revision: number,
  initial: Article["position"],
  save: (value: Position) => void
) {
  const paragraphs = [
    ...scroller.querySelectorAll<HTMLElement>("[data-paragraph]"),
  ];
  let anchor = initial;
  let timeout: number | undefined;
  let restoredTop = scroller.scrollTop;
  const flush = () => {
    if (timeout === undefined) {
      return;
    }
    clearTimeout(timeout);
    timeout = undefined;
    if (anchor) {
      save(anchor);
    }
  };
  const onScroll = () => {
    if (scroller.scrollTop === restoredTop) {
      return;
    }
    restoredTop = scroller.scrollTop;
    const next = visiblePosition(scroller, paragraphs, revision);
    if (next) {
      anchor = next;
      clearTimeout(timeout);
      timeout = window.setTimeout(flush, 800);
    }
  };
  // Reflow can move a line without changing scrollTop. Keep the logical anchor
  // across a fold, a font change or a late image load without writing a new op.
  const align = () => {
    if (anchor) {
      restore(scroller, paragraphs, anchor);
      restoredTop = scroller.scrollTop;
    }
  };
  align();
  const observer = new ResizeObserver(align);
  observer.observe(scroller.firstElementChild ?? scroller);
  scroller.addEventListener("scroll", onScroll);
  window.addEventListener("pagehide", flush);
  return () => {
    observer.disconnect();
    scroller.removeEventListener("scroll", onScroll);
    window.removeEventListener("pagehide", flush);
    flush();
  };
}

export function useReadingPosition(article: Article, p?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const initial = useRef(article.position);
  const { id, revision } = article;
  const currentVersion = useEffectEvent(() => article.version);
  useLayoutEffect(() => {
    const scroller = ref.current;
    if (!scroller) {
      return;
    }
    const position =
      p === undefined
        ? initial.current
        : { revision, paragraph: Number(p), offset: 0 };
    return trackPosition(
      scroller,
      revision,
      position?.revision === revision ? position : undefined,
      (value) => {
        void enqueue({
          id: crypto.randomUUID(),
          field: "position",
          target: id,
          base: currentVersion(),
          value,
        });
      }
    );
  }, [id, revision, p]);
  return ref;
}
