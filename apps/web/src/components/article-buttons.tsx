import {
  Bookmark,
  Circle,
  CircleCheck,
  Star,
  ExternalLink,
  Share2,
} from "lucide-react";

import { safeUrl } from "../lib/library";
import type { Article } from "../lib/library";
import { withKey } from "../lib/shortcuts";
import { useReader } from "../lib/view";
import { IconButton } from "./ui/controls";
import { KeyHint } from "./ui/shortcut";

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
  const label = withKey("原文を開く", "openOriginal");
  return (
    <a
      href={href}
      className="ib original-link"
      aria-label={label}
      title={label}
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLink aria-hidden="true" />
      <KeyHint name="openOriginal" />
    </a>
  );
}

function shareLink(article: Pick<Article, "episode" | "url">) {
  const link = safeUrl(article.url || article.episode?.audio);
  if (!link) {
    return;
  }
  const parsed = new URL(link);
  if (!article.url && parsed.search) {
    return;
  }
  for (const key of parsed.searchParams.keys()) {
    if (/token|password|signature|secret|^key$|^auth|^x-amz-/iu.test(key)) {
      return;
    }
  }
  return link;
}

async function nativeShare(url: string) {
  if (!navigator.share) {
    return false;
  }
  try {
    await navigator.share({ url });
    return true;
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError";
  }
}
export function ShareButton({ article }: { article: Article }) {
  const { notify } = useReader();
  const link = shareLink(article);
  if (!link) {
    return null;
  }
  async function share(url: string) {
    if (await nativeShare(url)) {
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      notify("URL をコピーしました");
    } catch {
      window.prompt("URL をコピー", url);
    }
  }
  return (
    <IconButton label="URL を共有" onClick={() => share(link)}>
      <Share2 />
    </IconButton>
  );
}
