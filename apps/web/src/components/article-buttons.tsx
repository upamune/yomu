import {
  Bookmark,
  Circle,
  CircleCheck,
  Star,
  ExternalLink,
} from "lucide-react";

import { IconButton } from "./ui/controls";

interface ToggleProps {
  active: boolean;
  change: (next: boolean) => void;
}

export function UnreadButton({ active, change }: ToggleProps) {
  return (
    <IconButton
      shortcut="read"
      label={active ? "既読にする" : "未読に戻す"}
      aria-pressed={active}
      onClick={() => change(!active)}
    >
      {active ? (
        <span className="unread-mark">
          <Circle />
        </span>
      ) : (
        <CircleCheck />
      )}
    </IconButton>
  );
}

export function BookmarkButton({ active, change }: ToggleProps) {
  return (
    <IconButton
      shortcut="save"
      label={active ? "保存を解除" : "あとで読む"}
      aria-pressed={active}
      onClick={() => change(!active)}
    >
      <Bookmark fill={active ? "currentColor" : "none"} />
    </IconButton>
  );
}

export function StarButton({ active, change }: ToggleProps) {
  return (
    <IconButton
      shortcut="star"
      label={active ? "スターを外す" : "スターを付ける"}
      starred={active}
      aria-pressed={active}
      onClick={() => change(!active)}
    >
      <Star fill={active ? "currentColor" : "none"} />
    </IconButton>
  );
}

export function OriginalLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      className="ib original-link"
      aria-label="原文を開く"
      title="原文を開く"
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLink aria-hidden="true" />
    </a>
  );
}
