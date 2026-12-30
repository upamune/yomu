import type { Article } from "../../packages/contracts/api.ts";
import { digest, type Store } from "./store.ts";

export const saved = 1,
  starred = 2,
  read = 4,
  clip = 8,
  removed = -1;

// Only changes to the projection advance its cursor. Playback, scroll position,
// private memos and background AI work must not cause a new ingest.
export function indexReading(db: Store, a: Article) {
  const flags =
    (a.saved ? saved : 0) |
    (a.level === "star" ? starred : 0) |
    (a.read ? read : 0);
  const now = db.now();
  const rows = [
    ["", flags, digest(JSON.stringify([a.revision, a.title, a.url, a.tags]))],
    ...(a.highlights ?? []).map((h) => [
      h.id,
      h.seconds == null ? 0 : clip,
      digest(JSON.stringify(h)),
    ]),
  ];
  const batch = JSON.stringify(rows);
  db.run(
    `INSERT INTO reading_index(article,mark,source,flags,fingerprint,changed)
    SELECT ?1, value->>0, ?2, value->>1, value->>2, ?3 FROM json_each(?4)
    WHERE key>0 OR value->>1!=0 OR EXISTS(SELECT 1 FROM reading_index WHERE article=?1 AND mark='')
    ON CONFLICT(article,mark) DO UPDATE SET seq=excluded.seq, source=excluded.source,
      flags=excluded.flags, fingerprint=excluded.fingerprint, changed=excluded.changed
    WHERE source!=excluded.source OR flags!=excluded.flags OR fingerprint!=excluded.fingerprint`,
    a.id,
    a.sourceId,
    now,
    batch,
  );
  if (a.highlights !== undefined)
    db.run(
      `REPLACE INTO reading_index(article,mark,source,flags,fingerprint,changed)
      SELECT article,mark,?,?, '',? FROM reading_index
      WHERE article=? AND mark!='' AND flags!=? AND mark NOT IN (SELECT value->>0 FROM json_each(?))`,
      a.sourceId,
      removed,
      now,
      a.id,
      removed,
      batch,
    );
}
