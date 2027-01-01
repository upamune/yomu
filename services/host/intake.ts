import { need, type Store } from "./store.ts";

export const intake = {
  batch: 500,
  batchBytes: 4 * 1024 * 1024,
  paragraphs: 500,
  paragraphLength: 16_384,
  articleBytes: 256 * 1024,
  sourceArticles: 2_500,
  libraryArticles: 10_000,
  revisions: 50_000,
  revisionBytes: 96 * 1024 * 1024,
  opmlBytes: 2 * 1024 * 1024,
  opmlDepth: 16,
  outlines: 1_000,
  feeds: 50,
  importItems: 1_000,
} as const;

export function checkBatch(count: number) {
  need(
    count <= intake.batch,
    `一度に取得できる記事は${intake.batch}件までです`,
    413,
  );
}

export function endsInExcerpt(paragraphs: string[]) {
  return /(?:…|\.\.\.|read more|continue reading|続きを読む|もっと読む)\s*(?:[\]）】»→])?\s*$/i.test(
    paragraphs.at(-1) ?? "",
  );
}

export function checkedText(
  paragraphs: string[],
  maxBytes: number = intake.articleBytes,
) {
  need(paragraphs.length <= intake.paragraphs, "記事の段落が多すぎます", 413);
  let bytes = 0;
  for (const p of paragraphs) {
    bytes += Buffer.byteLength(p);
    need(
      p.length <= intake.paragraphLength && bytes <= maxBytes,
      "記事の本文が長すぎます",
      413,
    );
  }
  return paragraphs;
}

// Run under the same write transaction as the inserts. Do not evict a
// reader's articles, queued edits, highlights, or pinned revisions.
export function checkIntake(
  db: Store,
  sourceId: string,
  fresh: number,
  versions: number,
  bytes: number,
  adopted = 0,
) {
  if (!versions && !adopted) return;
  const counts = db.one(
    `SELECT
    (SELECT count(*) FROM headlines) AS total,
    (SELECT count(*) FROM headlines WHERE source=?) AS perSource,
    count(*) AS versions, coalesce(sum(length(CAST(body AS BLOB))),0) AS bytes
    FROM revisions INDEXED BY revision_size`,
    sourceId,
  );
  if (fresh || adopted) {
    need(
      counts.perSource + fresh + adopted <= intake.sourceArticles,
      "配信元の記事数が上限に達しました",
      413,
    );
    need(
      counts.total + fresh <= intake.libraryArticles,
      "ライブラリの記事数が上限に達しました",
      413,
    );
  }
  need(
    counts.versions + versions <= intake.revisions &&
      counts.bytes + bytes <= intake.revisionBytes,
    "記事の保存容量が上限に達しました",
    413,
  );
}
