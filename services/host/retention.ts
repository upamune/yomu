import { chmodSync, statfsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import { dirname } from "node:path";
import type { Store } from "./store.ts";

const day = 86_400_000;

// Successful public responses are a short-lived diagnostic cache. Keep them
// out of the replicated library, the search index and the backup stream.
export class Captures {
  store: Store;
  cache: DatabaseSync;
  maxBytes: number;
  constructor(store: Store, maxBytes = 2_000_000_000) {
    this.store = store;
    this.maxBytes = maxBytes;
    const file = store.db.location();
    this.cache = new DatabaseSync(file ? file + ".captures" : ":memory:");
    if (file) chmodSync(file + ".captures", 0o600);
    this.cache.exec(`
      PRAGMA auto_vacuum=INCREMENTAL;
      CREATE TABLE IF NOT EXISTS captures (
        seq INTEGER PRIMARY KEY, id TEXT NOT NULL, at INTEGER NOT NULL, sealed TEXT NOT NULL, size INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS by_source ON captures(id,seq);
    `);
  }
  record(id: string, bytes: Buffer) {
    const sealed = this.store.seal(gzipSync(bytes).toString("base64"));
    if (sealed.length > this.maxBytes) return;
    this.cache
      .prepare("INSERT INTO captures(id,at,sealed,size) VALUES(?,?,?,?)")
      .run(id, this.store.now(), sealed, sealed.length);
    this.trim();
  }
  last(id: string) {
    const row = this.cache
      .prepare(
        "SELECT sealed FROM captures WHERE id=? AND at>? ORDER BY seq DESC LIMIT 1",
      )
      .get(id, this.store.now() - 7 * day);
    if (row)
      return gunzipSync(
        Buffer.from(this.store.open(String(row.sealed)), "base64"),
      );
  }
  trim() {
    this.cache
      .prepare("DELETE FROM captures WHERE at<=?")
      .run(this.store.now() - 7 * day);
    this.cache
      .prepare(
        `DELETE FROM captures WHERE seq IN (
      SELECT seq FROM (SELECT seq, SUM(size) OVER (ORDER BY seq DESC) AS total FROM captures) WHERE total>?
    )`,
      )
      .run(this.maxBytes);
    this.cache.exec("PRAGMA incremental_vacuum(1024)");
  }
}

// Keep identity, digest, URL and reading state even when a body expires.
// An old GUID still present upstream must not trigger another notification.
export function expireBodies(db: Store) {
  return db.atomic(() => {
    const cutoff = db.now() - 90 * day;
    const candidates = db.rows(
      `WITH refs AS (
      SELECT body FROM library WHERE kind IN ('messages','proposals') AND body IS NOT NULL
    ), pinned AS (
      SELECT json_extract(ref.value,'$.articleId') id, json_extract(ref.value,'$.revision') version
      FROM refs, json_each(refs.body,'$.citations') AS ref
    )
    SELECT r.id,r.version FROM revisions r
    JOIN library l ON l.kind='articles' AND l.id=r.id
    LEFT JOIN pinned p ON r.id=p.id AND r.version=p.version
    WHERE r.at<=? AND p.id IS NULL AND NOT json_extract(l.body,'$.saved')
      AND json_extract(l.body,'$.reading.revision') IS NOT r.version
      AND NOT EXISTS(SELECT 1 FROM json_each(l.body,'$.highlights') h WHERE json_extract(h.value,'$.revision')=r.version)
      AND json_array_length(r.body,'$.paragraphs')>0 LIMIT 500`,
      cutoff,
    );
    const current = db.many(
      "articles",
      candidates.map((r) => r.id),
    );
    for (const { id, version } of candidates) {
      db.run(
        "UPDATE revisions SET body=json_remove(json_set(body,'$.paragraphs',json('[]')),'$.episode.starts','$.episode.generated','$.episode.description','$.video','$.quotedPost','$.inserts','$.headings','$.codeBlocks','$.syntax') WHERE id=? AND version=?",
        id,
        version,
      );
      const article = current.get(id)!;
      if (article.revision !== version) continue;
      article.paragraphs = [];
      if (article.episode) {
        delete article.episode.starts;
        delete article.episode.generated;
        delete article.episode.description;
      }
      delete article.video;
      delete article.inserts;
      delete article.headings;
      delete article.quotedPost;
      delete article.codeBlocks;
      delete article.syntax;
      delete article.rss;
      db.index(article);
      db.put("articles", article);
    }
    return candidates.length;
  });
}

export function monitor(db: Store) {
  const file = db.db.location();
  const disk = statfsSync(file ? dirname(file) : ".");
  return {
    delayed: db.one(
      "SELECT count(*) n FROM polls WHERE due<?",
      db.now() - 3600000,
    )?.n,
    held: db.one("SELECT count(*) n FROM outbox WHERE status='held'")?.n,
    memory: process.memoryUsage().rss,
    availableBytes: disk.bavail * disk.bsize,
    totalBytes: disk.blocks * disk.bsize,
    usage: db.rows("SELECT * FROM usage"),
  };
}
