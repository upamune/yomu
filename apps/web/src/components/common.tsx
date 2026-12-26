import {
  AudioLines,
  Braces,
  Building2,
  Coffee,
  Orbit,
  Rss,
  Waves,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode, ComponentProps } from "react";

import { safeUrl } from "../lib/library";
import { errorText } from "../lib/session";
import { useReader } from "../lib/view";
import { Button } from "./ui/button";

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
    notice: error ? (
      <p role="alert" className="danger">
        {error}
      </p>
    ) : null,
  };
}
export function Action({
  primary = false,
  children,
  ...props
}: ComponentProps<typeof Button> & { primary?: boolean }) {
  return (
    <Button
      variant={primary ? "default" : "secondary"}
      size="lg"
      type="button"
      {...props}
    >
      {children}
    </Button>
  );
}
export function IconButton({
  label,
  children,
  className = "",
  ...props
}: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`ib ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
export function Brand() {
  return (
    <div className="identity">
      <svg viewBox="0 0 40 36" aria-hidden="true" fill="currentColor">
        <path d="M2 4h10.3a2 2 0 0 1 1.8 1.1l5.5 10.4-5.4 10.7L2 4ZM26.4 5.1A2 2 0 0 1 28.2 4H38L22.3 33.4a2 2 0 0 1-1.8 1.1H10.7z" />
      </svg>
      <span>yomu</span>
    </div>
  );
}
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
  const [failed, setFailed] = useState("");
  const original = safeUrl(url);
  const { place } = useReader();
  const src =
    import.meta.env.DEV && place.data
      ? original
      : original && `/v1/media/${target}`;
  if (!src || failed === src) {
    return fallback;
  }
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  );
}
const glyphs = [Waves, AudioLines, Braces, Building2, Coffee, Orbit, Rss];
export function Stamp({ id }: { id: string }) {
  const { library } = useReader();
  const source = library.sources.find((item) => item.id === id);
  const index =
    Math.max(
      0,
      library.sources.findIndex((item) => item.id === id)
    ) % glyphs.length;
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
  const { open } = useReader();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={side ? "side-sheet" : ""}
      onCancel={() => open()}
      closedby="any"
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
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="blank">
      <Rss />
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
