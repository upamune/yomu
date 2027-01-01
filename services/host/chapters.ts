import type { Article, Episode } from "../../packages/contracts/api.ts";
import type { Store } from "./store.ts";

type Links = NonNullable<Episode["noteLinks"]>;
const stamp =
  /^(?:[ \t]*[-*•–—][ \t]+)?[ \t]*[（(\[]?((?:\d{1,3}:)?\d{1,3}:[0-5]\d)(?!:\d)[）)\]]?(?:\s*[-–—|:：·]\s*|\s+)(.+)$/u;
const addresses = /https?:\/\/[^\s<>"'「」]+/giu;

function chapter(line: string, duration?: number) {
  const match = stamp.exec(line);
  if (!match) return;
  const [, time, caption] = match;
  const parts = time.split(":").map(Number);
  if (parts.length === 3 && parts[1] >= 60) return;
  const seconds = parts.reduce((total, n) => total * 60 + n, 0);
  const title = caption.trim().slice(0, 180);
  if (!title || seconds >= (duration || 604800)) return;
  return { seconds, title, time };
}

// Derive metadata after computing the feed fingerprint. A parser upgrade must
// not replace a saved transcript, its translation or its playback position.
export function withNotes(ep: Episode, paragraphs: string[]): Episode {
  const notes =
    ep.description !== undefined
      ? [ep.description]
      : ep.starts
        ? []
        : paragraphs;
  const links: Links = {};
  const chapters = new Map<number, string>();
  let count = 0;
  for (const [i, text] of notes.entries()) {
    let offset = 0;
    for (const line of text.split("\n")) {
      const cue = chapter(line, ep.duration);
      if (cue && count < 600) {
        const start = offset + line.indexOf(cue.time);
        (links[i] ??= []).push({
          start,
          end: start + cue.time.length,
          seconds: cue.seconds,
        });
        if (!chapters.has(cue.seconds) && chapters.size < 300)
          chapters.set(cue.seconds, cue.title);
        count++;
      }
      for (const match of line.matchAll(addresses)) {
        if (count >= 600) break;
        if (match[0].length > 2048) continue;
        const address = match[0]
          .replace(/[.,;:!?、。！？，）\]]+$/u, "")
          .replace(/(?<!\([^)]{0,256})\)$/u, "");
        const url = URL.parse(address);
        if (!url || url.username || url.password) continue;
        const start = offset + match.index;
        (links[i] ??= []).push({ start, end: start + address.length });
        count++;
      }
      offset += line.length + 1;
    }
  }
  if (!count) return ep;
  // One mention can be a wall-clock time. Only promote a list to chapters.
  const outline =
    chapters.size >= 2
      ? Array.from(chapters, ([start, title]) => ({ start, title })).sort(
          (a, b) => a.start - b.start,
        )
      : undefined;
  return {
    ...ep,
    noteLinks: links,
    chapters: ep.chapters?.length ? ep.chapters : outline,
  };
}

export function migrateChapters(db: Store) {
  if (db.one("SELECT 1 FROM config WHERE key='episodeNotes'")) return;
  db.atomic(() => {
    // Scan old rows backwards. Replacing an article advances its sync cursor.
    let before = Number.MAX_SAFE_INTEGER;
    for (;;) {
      const rows = db.rows(
        "SELECT seq,body FROM library WHERE kind='articles' AND seq<? AND json_type(body,'$.episode')='object' ORDER BY seq DESC LIMIT 16",
        before,
      );
      if (!rows.length) break;
      for (const row of rows) {
        before = row.seq;
        const article: Article = JSON.parse(row.body);
        const ep = article.episode!;
        const next = withNotes(ep, article.paragraphs);
        if (next !== ep) db.put("articles", { ...article, episode: next });
      }
    }
    db.run("INSERT OR IGNORE INTO config VALUES('episodeNotes','1')");
  });
}
