import { withNotes } from "./chapters.ts";
import { samePermalink } from "./medium.ts";
import type { Article, Source } from "../../packages/contracts/api.ts";
import type { Entry } from "./parse.ts";
import { digest, need, type Store } from "./store.ts";
import { checkIntake } from "./intake.ts";
import { queueRss, rssProvider } from "./auto-read.ts";
import { allowedSource } from "./selection.ts";

export const singleSource = (url: URL) => digest("later:" + url.origin);

function attach(db: Store, source: Source, articles: Article[]) {
  if (!articles.length) return;
  checkIntake(db, source.id, 0, 0, 0, articles.length);
  const previous = new Set(articles.map((a) => a.sourceId));
  const provider = rssProvider(db.settings, source);
  for (const a of articles) {
    a.sourceId = source.id;
    a.source = source.title;
    a.version++;
    if (provider) queueRss(a, provider);
    db.run(
      "UPDATE headlines SET source=?,published=? WHERE id=?",
      source.id,
      a.published,
      a.id,
    );
    db.put("articles", a);
    db.index(a);
  }
  db.run(
    `REPLACE INTO library(kind,id,body)
    SELECT 'sources',value,NULL FROM json_each(?)
    WHERE NOT EXISTS (SELECT 1 FROM headlines WHERE source=value)`,
    JSON.stringify([...previous]),
  );
}

// The reader explicitly picked this feed. Older pages may have fallen out
// of its latest window. Never move a page away from an existing subscription.
export function attachSelected(db: Store, source: Source, id?: string) {
  if (!id) return;
  const article = db.article(id);
  if (article.sourceId === source.id) return;
  const old = db.get("sources", article.sourceId);
  need(
    old?.single && !old.blocked && !source.single && !source.blocked,
    "この項目を購読にまとめることはできません",
    409,
  );
  attach(db, source, [article]);
}

type Incoming = { id: string; e: Entry };
function matchKey(source: Source, { id, e }: Incoming, selected?: Article) {
  const url = URL.parse(e.url);
  if (url) url.hash = "";
  const single = url && singleSource(url);
  const exact = url && digest(single + "\0" + url.href);
  const audio = selected?.episode?.audio;
  const solo = audio && audio === e.episode?.audio ? selected.id : exact;
  // Automatic adoption is restricted to the publisher's own origin.
  const auto =
    url &&
    allowedSource(source) &&
    URL.parse(source.url)?.origin === url.origin;
  return { id, solo, single: auto ? single : null };
}

function mergeEpisode(a: Article, e: Entry) {
  if (!e.episode) return;
  const prior = a.episode;
  a.episode = {
    ...prior,
    audio: e.episode.audio,
    duration: e.episode.duration ?? prior?.duration,
    chapters: e.episode.chapters ?? prior?.chapters,
    chaptersUrl: e.episode.chaptersUrl ?? prior?.chaptersUrl,
    transcriptUrl: e.episode.transcriptUrl ?? prior?.transcriptUrl,
    language: e.episode.language ?? prior?.language,
  };
  a.episode = withNotes(a.episode, a.paragraphs);
  a.image ??= e.image;
  if (a.saved && a.episode.transcriptUrl && !a.episode.starts && !a.speech)
    a.content = "queued";
}

// Keep the original id, revision and full text. Polls often contain just
// excerpts. Remember their GUID so a replay cannot create another copy.
export function reconcileFeed<T extends Incoming>(
  db: Store,
  source: Source,
  rows: T[],
  selectedId?: string,
) {
  const selected = selectedId ? db.article(selectedId) : undefined;
  const keys = rows.map((row) =>
    source.single ? { id: row.id } : matchKey(source, row, selected),
  );
  const known = new Map(
    db
      .rows(
        `
    WITH incoming AS (SELECT value->>'id' id,value->>'solo' solo,value->>'single' single FROM json_each(?))
    SELECT j.id,r.version,r.digest,json_extract(r.body,'$.url') url,b.permalink bound,h.id solo
    FROM incoming j
    LEFT JOIN revisions r ON r.id=j.id AND r.version=(SELECT max(version) FROM revisions WHERE id=j.id)
    LEFT JOIN feed_bindings b ON b.item=j.id
    LEFT JOIN headlines h ON r.id IS NULL AND b.item IS NULL AND h.id=j.solo AND h.source IN (j.single,?)
    LEFT JOIN library s ON h.source=j.single AND s.kind='sources' AND s.id=h.source
    WHERE r.id IS NOT NULL OR b.item IS NOT NULL OR h.source=?
       OR (json_extract(s.body,'$.single') AND NOT json_extract(s.body,'$.blocked') AND NOT json_extract(s.body,'$.muted'))
  `,
        JSON.stringify(keys),
        source.id,
        source.id,
      )
      .map((r) => [r.id, r]),
  );
  const candidates = db.many(
    "articles",
    [...known.values()].filter((r) => r.solo).map((r) => r.solo),
  );
  const moved: Article[] = [];
  const keep = rows.filter(({ id, e }) => {
    const match = known.get(id);
    if (match?.bound != null) {
      need(
        !match.bound || !e.url || samePermalink(match.bound, e.url),
        "記事 ID が衝突しました",
        409,
      );
      return false;
    }
    const a = candidates.get(match?.solo);
    if (!a || (a.episode && a.episode.audio !== e.episode?.audio)) return true;
    db.run(
      `INSERT INTO feed_bindings(item,article,permalink) VALUES(?,?,?)
      ON CONFLICT(article) DO UPDATE SET item=excluded.item,permalink=excluded.permalink`,
      id,
      a.id,
      e.url,
    );
    if (e.published) a.published = e.published;
    mergeEpisode(a, e);
    if (a.sourceId === source.id) {
      a.version++;
      db.put("articles", a);
      db.run("UPDATE headlines SET published=? WHERE id=?", a.published, a.id);
    } else moved.push(a);
    candidates.delete(a.id);
    return false;
  });
  attach(db, source, moved);
  return { known, keep };
}
