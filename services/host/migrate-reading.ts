import { indexReading } from "./reading-index.ts";
import type { Store } from "./store.ts";

// Keep retired documents and cited originals separate from the active library.
// Recovery is offline, and never needs to recreate the old API or its clients.
export function migrateReading(db: Store) {
  // One-time conversion, before the first device snapshot or MCP read.
  if (!db.one("SELECT 1 FROM config WHERE key='articleMemos'"))
    db.atomic(() => {
      db.run(
        `REPLACE INTO library(kind,id,body) SELECT kind,id,json_remove(json_set(body,'$.memos',json_array(json_object(
      'id',lower(hex(randomblob(16))), 'text',json_extract(body,'$.saveNote'), 'kind','saved',
      'createdAt',coalesce(json_extract(body,'$.reading.at'),json_extract(body,'$.published'),?)
    ))),'$.saveNote') FROM library WHERE kind='articles' AND json_type(body,'$.saveNote')='text'`,
        db.now(),
      );
      db.run("INSERT INTO config VALUES('articleMemos','1')");
    });
  if (db.one("SELECT 1 FROM config WHERE key='readingIndex'")) return;
  db.atomic(() => {
    if (
      db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='edits'")
    ) {
      db.db.exec(`
        CREATE TABLE retired_documents(kind TEXT,id TEXT,version INTEGER,body TEXT,at INTEGER,PRIMARY KEY(kind,id,version));
        INSERT INTO retired_documents SELECT 'edit',id,version,body,at FROM edits;
        INSERT INTO retired_documents SELECT kind,id,0,body,NULL FROM library WHERE
          body IS NOT NULL AND (kind='pages' OR (kind='proposals' AND json_extract(body,'$.kind')='wiki'));
        INSERT INTO retired_documents
          SELECT 'source',r.id,r.version,r.body,r.at FROM revisions r JOIN (
            SELECT DISTINCT json_extract(c.value,'$.articleId') id, json_extract(c.value,'$.revision') version
            FROM retired_documents d, json_each(d.body,'$.citations') c
          ) refs ON r.id=refs.id AND r.version=refs.version;
        DROP TABLE edits;
        DELETE FROM library WHERE kind='pages';
        DELETE FROM signals WHERE kind='wiki';
        DELETE FROM pending WHERE id IN (SELECT id FROM retired_documents WHERE kind='proposals');
        REPLACE INTO library(kind,id,body) SELECT 'proposals',id,NULL FROM retired_documents WHERE kind='proposals';
        UPDATE config SET value=json_remove(value,'$.ai.assignments.wiki') WHERE key='settings';
      `);
    }
    const start = db.now();
    for (const row of db.db
      .prepare(
        "SELECT body FROM library WHERE kind='articles' AND body IS NOT NULL ORDER BY seq",
      )
      .iterate())
      indexReading(db, JSON.parse(String(row.body)));
    db.run("INSERT INTO config VALUES('readingIndex',?)", String(start));
  });
}
