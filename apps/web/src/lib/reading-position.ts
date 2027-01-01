import { useEffectEvent, useLayoutEffect, useRef } from "react";

import { op } from "./library";
import type { Article } from "./library";
import { enqueue } from "./session";

type Position = NonNullable<Article["position"]>;

// A highlight splits a paragraph into multiple text nodes. Positions use
// UTF-16 offsets in the complete original paragraph, independent of markup.
function caret(element: HTMLElement, range: Range, offset: number) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { length } = node as Text;
    if (remaining <= length) {
      range.setStart(node, remaining);
      range.collapse(true);
      return;
    }
    remaining -= length;
  }
  range.selectNodeContents(element);
  range.collapse(false);
}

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
  caret(element, range, position.offset);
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
  let hi = node.textContent?.length ?? 0;
  while (offset < hi) {
    const mid = Math.floor((hi + offset) / 2);
    caret(node, range, mid);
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
    if (
      scroller.classList.contains("following-audio") ||
      scroller.scrollTop === restoredTop
    ) {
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
    if (anchor && !scroller.classList.contains("following-audio")) {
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

export function useReadingPosition(
  article: Article,
  p?: string,
  single?: number
) {
  const ref = useRef<HTMLDivElement>(null);
  // A direct paragraph-translation link has its own destination. Changing modes in
  // the open reader should leave the line under the reader's eyes in place.
  const initial = useRef(
    single === undefined
      ? article.position
      : { revision: article.revision, paragraph: single, offset: 0 }
  );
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
        void enqueue(
          op({ id, version: currentVersion() }, { field: "position", value })
        );
      }
    );
  }, [id, revision, p]);
  return ref;
}
