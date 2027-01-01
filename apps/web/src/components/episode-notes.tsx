import { safeUrl } from "../lib/library";
import type { Article } from "../lib/library";
import { usePlayback } from "./playback";

interface NoteProps {
  article: Article;
  text: string;
  index: number;
  from?: number;
  to?: number;
}
export function NoteText({
  article,
  text,
  index,
  from = 0,
  to = text.length,
}: NoteProps) {
  const player = usePlayback();
  const pieces = [];
  let cursor = from;
  for (const { start, end, seconds } of article.episode?.noteLinks?.[index] ??
    []) {
    if (start < cursor || end > to || end <= start) {
      continue;
    }
    const label = text.slice(start, end);
    pieces.push(text.slice(cursor, start));
    if (seconds === undefined) {
      pieces.push(<ExternalNote key={start} label={label} />);
    } else {
      pieces.push(
        <button
          className="episode-seek"
          type="button"
          key={start}
          onClick={() => player.play(article, seconds)}
        >
          {label}
        </button>
      );
    }
    cursor = end;
  }
  pieces.push(text.slice(cursor, to));
  return pieces;
}

function ExternalNote({ label }: { label: string }) {
  const href = safeUrl(label);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  ) : (
    label
  );
}
