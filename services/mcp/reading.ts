import { z } from "zod";
import type {
  Article,
  Message,
  ReadingItem,
  ReadingPage,
  Source,
} from "../../packages/contracts/api.ts";
import type { Identity } from "../host/auth.ts";
import { digest, need, type Store } from "../host/store.ts";
import { clip, read, removed, saved, starred } from "../host/reading-index.ts";

export const articleInput = z.strictObject({
  id: z.string().min(1).max(150),
  revision: z.int().positive().optional(),
});
export const pagination = z.strictObject({
  cursor: z
    .string()
    .max(100)
    .regex(/^\d+\.\d+\.[a-f0-9]{24}$/)
    .optional(),
  since: z.int().nonnegative().optional(),
  limit: z.int().min(1).max(50).optional(),
});
const filters = {
  highlights: "mark!='' AND flags>=0",
  clips: "flags=" + clip,
  saved_articles: "mark='' AND (flags & " + saved + ")>0",
  starred_articles: "mark='' AND (flags & " + starred + ")>0",
  read_articles: "mark='' AND (flags & " + read + ")>0",
  changes: "1",
};
export const collections = [...Object.keys(filters), "conversations"] as (
  keyof typeof filters | "conversations"
)[];
export const readingInput = pagination.extend({
  collection: z.enum(collections),
});

export function inScope(user: Identity, source: Source) {
  return (
    !source.blocked &&
    source.status !== "停止" &&
    !source.url.includes("…") &&
    (user.folder === null ||
      source.folder === user.folder ||
      source.extraFolders?.includes(user.folder) === true)
  );
}
export function readingArticle(db: Store, user: Identity, input: unknown) {
  need(user.scopes.includes("articles"), "記事の権限が必要です", 403);
  const { id, revision } = articleInput.parse(input);
  const a = db.article(id, revision);
  need(inScope(user, need(db.get("sources", a.sourceId))), "範囲外です", 403);
  delete a.saveNote;
  return a;
}
function source(a: Article) {
  return { articleId: a.id, revision: a.revision, title: a.title, url: a.url };
}

type Entry = { seq: number; article: string; mark: string; flags: number };
function materialize(db: Store, entries: Entry[]): ReadingItem[] {
  const articles = db.many(
    "articles",
    entries.map((e) => e.article),
  );
  const marks = entries.map((e) => {
    if (!e.mark || e.flags === removed) return;
    return need(
      articles.get(e.article)?.highlights?.find((h) => h.id === e.mark),
    );
  });
  const refs = entries.flatMap((e, i) =>
    marks[i] ? [{ articleId: e.article, revision: marks[i]!.revision }] : [],
  );
  const original = db.articles(refs, articles);
  return entries.map((e, i) => {
    if (e.flags === removed)
      return { kind: "deleted", articleId: e.article, markId: e.mark };
    const mark = marks[i];
    if (mark) {
      const a = original(e.article, mark.revision);
      return {
        kind: "highlight",
        ...source(a),
        mark,
        original: a.paragraphs[mark.paragraph],
      };
    }
    const a = need(articles.get(e.article));
    return {
      kind: "article",
      ...source(a),
      saved: a.saved,
      starred: a.level === "star",
      read: a.read,
      tags: a.tags,
    };
  });
}

// A thread can reference earlier answers. Suppress the whole thread when any
// original is unavailable, even if the most recent answer only cites public text.
function messages(
  db: Store,
  after: number,
  since: number,
  limit: number,
  sources: string[],
) {
  return db.rows<{ seq: number; body: string }>(
    `
    SELECT m.seq,m.body FROM library m
    WHERE m.kind='messages' AND m.body IS NOT NULL AND m.seq>?
      AND m.body->'agent' IS NULL AND NOT coalesce(m.body->>'pending',0) AND m.body->>'at'>=?
      AND NOT EXISTS(
        SELECT 1 FROM library t, json_each(t.body,'$.citations') c
        LEFT JOIN library a ON a.kind='articles' AND a.id=c.value->>'articleId'
        WHERE t.kind='messages' AND t.body IS NOT NULL
          AND json_extract(t.body,'$.thread')=json_extract(m.body,'$.thread')
          AND (a.body IS NULL OR a.body->>'sourceId' NOT IN (SELECT value FROM json_each(?)))
      ) ORDER BY m.seq LIMIT ?`,
    after,
    since,
    JSON.stringify(sources),
    limit,
  );
}

export function listReading(
  db: Store,
  user: Identity,
  input: unknown,
): ReadingPage {
  const {
    collection,
    cursor,
    limit = 25,
    since: start,
  } = readingInput.parse(input);
  const [position, time] = cursor?.split(".") ?? ["0", "0"];
  const since = start ?? Number(time);
  need(user.scopes.includes("articles"), "記事の権限が必要です", 403);
  const chat = collection === "conversations";
  if (chat)
    need(
      user.folder === null && user.scopes.includes("conversations"),
      "会話の権限が必要です",
      403,
    );
  const allowed: string[] = [],
    restricted: string[] = [];
  for (const s of db.all("sources"))
    (inScope(user, s) ? allowed : restricted).push(s.id);
  // A newly joined folder can expose items older than the last page. Make
  // the caller re-list instead of silently losing that history.
  const scope = digest(
    JSON.stringify([
      user.id,
      collection,
      since,
      (user.folder === null ? restricted : allowed).sort(),
    ]),
  ).slice(0, 24);
  const after = Number(position);
  need(
    Number.isSafeInteger(since) &&
      Number.isSafeInteger(after) &&
      (!cursor || cursor === after + "." + since + "." + scope),
    "取得条件が変わりました。最初から取得してください",
    409,
  );
  function page<T extends { seq: number }>(
    rows: T[],
    build: (selected: T[]) => ReadingItem[],
  ): ReadingPage {
    const more = rows.length > limit;
    if (more) rows.pop();
    return {
      items: build(rows),
      more,
      cursor: (rows.at(-1)?.seq ?? after) + "." + since + "." + scope,
    };
  }
  if (chat)
    return page(messages(db, after, since, limit + 1, allowed), (rows) =>
      rows.map(({ body }) => ({
        kind: "message",
        message: JSON.parse(body) as Message,
      })),
    );
  return page(
    db.rows<Entry>(
      `SELECT seq,article,mark,flags FROM reading_index
      WHERE seq>? AND changed>=? AND source IN (SELECT value FROM json_each(?))
        AND ${filters[collection]} ORDER BY seq LIMIT ?`,
      after,
      since,
      JSON.stringify(allowed),
      limit + 1,
    ),
    (rows) => materialize(db, rows),
  );
}
