import { useMediaQuery } from "@mantine/hooks";
import {
  AudioLines,
  Braces,
  Building2,
  Coffee,
  Headphones,
  Orbit,
  Rss,
  RefreshCw,
  Waves,
  X,
} from "lucide-react";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";

import { safeUrl } from "../lib/library";
import { errorText } from "../lib/session";
import { useReader } from "../lib/view";
import { IconButton } from "./ui/controls";

export function useAction() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function run(action: () => Promise<unknown>) {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return {
    error,
    busy,
    run,
    clearError: () => setError(""),
    notice: error ? (
      <p role="alert" className="danger">
        {error}
      </p>
    ) : null,
  };
}
export const ArticleImageRetry = createContext<number | undefined>(undefined);

export function SafeImage({
  url,
  target,
  alt = "",
  className,
  fallback = null,
}: {
  url?: string;
  target: string;
  alt?: string;
  className?: string;
  fallback?: ReactNode;
}) {
  const retry = useContext(ArticleImageRetry);
  const [failed, setFailed] = useState<{
    src: string;
    retry: number | undefined;
  }>();
  const original = safeUrl(url);
  const { mediaUrl } = useReader();
  const src = original && mediaUrl(target, original);
  if (!src) {
    return fallback;
  }
  if (failed?.src === src && failed.retry === retry) {
    return retry === undefined ? (
      fallback
    ) : (
      <button
        type="button"
        className={className}
        onClick={() => setFailed(undefined)}
      >
        <RefreshCw aria-hidden size={18} />
        画像を再読み込み
      </button>
    );
  }
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed({ src, retry })}
    />
  );
}
const glyphs = [Waves, AudioLines, Braces, Building2, Coffee, Orbit, Rss];
export function ResultImage({
  article,
}: {
  article?: { id: string; image?: string };
}) {
  if (!article?.image) {
    return null;
  }
  return (
    <span className="result-image">
      <SafeImage
        target={`article/${encodeURIComponent(article.id)}`}
        url={article.image}
      />
    </span>
  );
}

export function Stamp({ id }: { id: string }) {
  const { sourcesById } = useReader();
  const entry = sourcesById.get(id);
  const source = entry?.source;
  const index = (entry?.index ?? 0) % glyphs.length;
  const Glyph = glyphs[index];
  return (
    <span className={`stamp stamp-${index}`}>
      <SafeImage
        target={`source/${encodeURIComponent(id)}`}
        url={source?.icon}
        fallback={<Glyph />}
      />
    </span>
  );
}
export function Sheet({
  title,
  children,
  side = false,
}: {
  title: string;
  children: ReactNode;
  side?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { open, active } = useReader();
  const wide = useMediaQuery("(min-width: 680px)");
  const docked = Boolean(side && active && wide);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (docked) {
      dialog.show();
    } else {
      dialog.showModal();
    }
    return () => dialog.close();
  }, [docked]);
  const baseClass = side ? "side-sheet" : "";
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={docked ? "side-sheet docked" : baseClass}
      onCancel={() => open()}
      closedby={docked ? "closerequest" : "any"}
    >
      <div className="sheet">
        <div className="sheet-head">
          <h2>{title}</h2>
          <IconButton label="閉じる" onClick={() => open()}>
            <X />
          </IconButton>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Blank({
  title,
  children,
  podcast = false,
}: {
  title: string;
  podcast?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="blank">
      {podcast ? <Headphones /> : <Rss />}
      <p>{title}</p>
      {children}
    </div>
  );
}
export function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
