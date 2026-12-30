import { Bookmark, BookmarkMinus, Circle, CircleCheck } from "lucide-react";
import type { ReactNode, TouchEvent } from "react";
import { useRef } from "react";

import type { Article } from "../lib/library";
import { op } from "../lib/library";
import { enqueue } from "../lib/session";

const reveal = 88;

interface Drag {
  x: number;
  y: number;
  active: boolean;
  sample: { x: number; time: number };
}

function dragOffset(drag: Drag, x: number, y: number) {
  const dx = x - drag.x;
  const dy = y - drag.y;
  if (!drag.active) {
    if (Math.hypot(dx, dy) < 8) {
      return 0;
    }
    if (Math.abs(dx) <= Math.abs(dy) * 1.2) {
      return null;
    }
    drag.active = true;
  }
  const beyond = Math.max(0, Math.abs(dx) - reveal);
  return (
    Math.sign(dx) *
    (Math.min(Math.abs(dx), reveal) + (reveal * beyond) / (2 * reveal + beyond))
  );
}

function commit(article: Article, drag: Drag, event: TouchEvent) {
  const x = event.changedTouches[0].clientX;
  const dx = x - drag.x;
  const elapsed = Math.max(1, event.timeStamp - drag.sample.time);
  const speed = ((x - drag.sample.x) * Math.sign(dx)) / elapsed;
  if (Math.abs(dx) < reveal && !(Math.abs(dx) >= 48 && speed >= 0.9)) {
    return;
  }
  const field = dx > 0 ? "read" : "saved";
  void enqueue(op(article, { field, value: !article[field] }));
}

export function SwipeEntry({
  article,
  children,
}: {
  article: Article;
  children: ReactNode;
}) {
  const drag = useRef<Drag | null>(null);
  const swiped = useRef(false);
  function reset(node: HTMLElement) {
    drag.current = null;
    node.style.removeProperty("--pull");
    delete node.dataset.drag;
  }
  function start(event: TouchEvent<HTMLDivElement>) {
    const point = event.touches.item(0);
    if (!point || event.touches.length !== 1) {
      reset(event.currentTarget);
      return;
    }
    const { clientX: x, clientY: y } = point;
    drag.current = {
      x,
      y,
      active: false,
      sample: { x, time: event.timeStamp },
    };
    swiped.current = false;
  }
  function move(event: TouchEvent<HTMLDivElement>) {
    const { current } = drag;
    const point = event.touches.item(0);
    if (!current || !point) {
      return;
    }
    const { clientX: x, clientY: y } = point;
    const dx = dragOffset(current, x, y);
    if (dx === null) {
      reset(event.currentTarget);
      return;
    }
    if (!current.active) {
      return;
    }
    swiped.current = true;
    if (event.timeStamp - current.sample.time > 80) {
      current.sample = { x, time: event.timeStamp };
    }
    event.currentTarget.dataset.drag =
      Math.abs(dx) >= reveal ? "ready" : "moving";
    event.currentTarget.style.setProperty("--pull", `${dx}px`);
  }

  const Read = article.read ? Circle : CircleCheck;
  const Save = article.saved ? BookmarkMinus : Bookmark;
  return (
    <div
      className="swipe-entry"
      onTouchStart={start}
      onTouchMove={move}
      onTouchEnd={(event) => {
        if (drag.current?.active) {
          commit(article, drag.current, event);
        }
        reset(event.currentTarget);
      }}
      onTouchCancel={(event) => reset(event.currentTarget)}
      onPointerDown={() => {
        swiped.current = false;
      }}
      onClickCapture={(event) => {
        if (swiped.current && event.detail) {
          event.stopPropagation();
        }
      }}
    >
      <div className="swipe-track">
        <span aria-hidden="true">
          <Read />
          {article.read ? "未読に戻す" : "既読にする"}
        </span>
        {children}
        <span aria-hidden="true">
          <Save />
          {article.saved ? "保存を解除" : "あとで読む"}
        </span>
      </div>
    </div>
  );
}
