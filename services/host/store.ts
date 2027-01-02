import { migrateChapters } from "./chapters.ts";
import { migrateBriefing } from "./migrate-briefing.ts";
import { migrateReading } from "./migrate-reading.ts";
import { indexReading } from "./reading-index.ts";
import { chmodSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import {
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import type {
  Snapshot,
  Settings,
  Source,
  Article,
} from "../../packages/contracts/api.ts";
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const token = () => randomBytes(32).toString("base64url");
export const normalize = (s: string) => s.normalize("NFKC").toLowerCase();
export class Problem extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export function need<T>(
  v: T,
  message = "入力を確認してください",
  status = 400,
): NonNullable<T> {
  if (!v) throw new Problem(message, status);
  return v as NonNullable<T>;
}
const kinds = [
  "sources",
  "articles",
  "issues",
  "messages",
  "proposals",
  "deliveries",
] as const;
type Kind = (typeof kinds)[number];
type Item<K extends Kind> = Snapshot[K][number];
type Revision = Pick<
  Article,
  | "id"
  | "revision"
  | "title"
  | "url"
  | "paragraphs"
  | "video"
  | "quotedPost"
  | "episode"
  | "inserts"
  | "headings"
  | "codeBlocks"
  | "syntax"
  | "author"
  | "image"
  | "attachments"
>;
const route = { enabled: false, mode: "edition", filter: "picks" } as const;
export const defaults: Settings = {
  enabled: true,
  days: 21,
  searches: [],
  times: ["07:30"],
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  zone: "Asia/Tokyo",
  email: route,
  webhook: { enabled: false, mode: "instant", filter: "stars" },
  providers: [],
};
export class Store {
  db: DatabaseSync;
  key: Buffer;
  now = () => Date.now();
  private writes = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  constructor(path = ":memory:", key = randomBytes(32)) {
    this.key = key;
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") chmodSync(path, 0o600);
    if (
      process.env.NODE_ENV === "production" &&
      process.versions.sqlite!.localeCompare("3.51.3", "en", {
        numeric: true,
      }) < 0
    )
      throw Error("upgrade SQLite");
    this.db.exec(
      "PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;",
    );
    const schema = readFileSync(
      new URL("../../db/migrations/001.sql", import.meta.url),
      "utf8",
    );
    this.db.exec(schema);
    // Older clocks have no known writer. Keep their version until the next edit.
    this.atomic(() => {
      if (
        !this.one(
          "SELECT 1 FROM pragma_table_info('clocks') WHERE name='writer'",
        )
      )
        this.db.exec("ALTER TABLE clocks ADD COLUMN writer TEXT");
    });
    if (
      !this.one(
        "SELECT 1 FROM pragma_table_info('translation_jobs') WHERE name='reasoning'",
      )
    ) {
      this.atomic(() => {
        this.db.exec(`DROP INDEX translation_pending;
          ALTER TABLE translation_parts RENAME TO previous_parts;
          ALTER TABLE translation_jobs RENAME TO previous_jobs;`);
        this.db.exec(schema);
        this.db
          .exec(`INSERT INTO translation_jobs SELECT *,'' FROM previous_jobs;
          INSERT INTO translation_parts SELECT * FROM previous_parts;
          DROP TABLE previous_parts;
          DROP TABLE previous_jobs;`);
      });
    }
    // The unindexed FTS id column cannot locate a row efficiently. Retain
    // existing rowids once, then replace each document by its stable rowid.
    if (
      !this.one(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='search_keys'",
      )
    ) {
      this.atomic(() =>
        this.db.exec(`
        CREATE TABLE IF NOT EXISTS search_keys (doc INTEGER PRIMARY KEY, id TEXT UNIQUE);
        INSERT OR IGNORE INTO search_keys SELECT rowid,id FROM search;
      `),
      );
    }
    if (path !== ":memory:") {
      this.run(
        "INSERT OR IGNORE INTO config VALUES('keyCheck',?)",
        this.seal("yomu-v1"),
      );
      need(
        this.open(
          this.one("SELECT value FROM config WHERE key='keyCheck'")!.value,
        ) === "yomu-v1",
      );
    }
    migrateReading(this);
    migrateChapters(this);
    this.run(
      "INSERT OR IGNORE INTO series VALUES ('main',0,?,NULL)",
      this.now(),
    );
    migrateBriefing(this);
  }
  run(sql: string, ...args: SQLInputValue[]) {
    let statement = this.writes.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      if (this.writes.size < 128) this.writes.set(sql, statement);
    }
    return statement.run(...args);
  }
  rows<T = Record<string, any>>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...args) as T[];
  }
  one(sql: string, ...args: SQLInputValue[]) {
    return this.rows(sql, ...args)[0];
  }
  atomic<T>(work: () => T): T {
    if (this.db.isTransaction) return work();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      if (result instanceof Promise) throw Error("asynchronous transaction");
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  seal(s: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key, iv);
    return Buffer.concat([
      iv,
      cipher.update(s, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64");
  }
  open(data: string) {
    const b = Buffer.from(data, "base64"),
      cipher = createDecipheriv("aes-256-gcm", this.key, b.subarray(0, 12));
    cipher.setAuthTag(b.subarray(-16));
    return Buffer.concat([
      cipher.update(b.subarray(12, -16)),
      cipher.final(),
    ]).toString();
  }
  get settings(): Settings {
    return {
      ...defaults,
      ...JSON.parse(
        this.one("SELECT value FROM config WHERE key='settings'")?.value ??
          "{}",
      ),
    };
  }
  set settings(settings: Settings) {
    this.run(
      "REPLACE INTO config VALUES('settings',?)",
      JSON.stringify(settings),
    );
  }
  get<K extends Kind>(kind: K, id: string): Item<K> | undefined {
    const body = this.one(
      "SELECT body FROM library WHERE kind=? AND id=?",
      kind,
      id,
    )?.body;
    if (body) return JSON.parse(body);
  }
  many<K extends Kind>(kind: K, ids: Iterable<string>) {
    const unique = [...new Set(ids)];
    const result = new Map<string, Item<K>>();
    if (unique.length) {
      for (const row of this.rows(
        "SELECT id,body FROM library WHERE kind=? AND id IN (SELECT value FROM json_each(?)) AND body IS NOT NULL",
        kind,
        JSON.stringify(unique),
      ))
        result.set(row.id, JSON.parse(row.body));
    }
    return result;
  }
  // Return a request-local reader. Current permissions and reading state
  // belong to the article, while the quoted text belongs to the pinned revision.
  articles(
    refs: { articleId: string; revision?: number }[],
    current = this.many(
      "articles",
      refs.map((r) => r.articleId),
    ),
  ) {
    // Multiple notes and citations often pin the same body. Send just one
    // (article, revision) pair to SQLite, never the quotes or notes.
    const older = new Map<string, { articleId: string; revision: number }>();
    for (const { articleId, revision } of refs) {
      if (revision && current.get(articleId)?.revision !== revision)
        older.set(articleId + "/" + revision, { articleId, revision });
    }
    const historical = new Map<string, Revision>();
    if (older.size) {
      for (const row of this.rows(
        `SELECT r.id,r.version,r.body FROM json_each(?) j
        JOIN revisions r ON r.id=json_extract(j.value,'$.articleId') AND r.version=json_extract(j.value,'$.revision')`,
        JSON.stringify([...older.values()]),
      )) {
        historical.set(row.id + "/" + row.version, JSON.parse(row.body));
      }
    }
    return (id: string, revision?: number): Article => {
      const a = need(current.get(id), "記事が見つかりません", 404);
      if (!revision || a.revision === revision) return a;
      const old = need(
        historical.get(id + "/" + revision),
        "版が見つかりません",
        404,
      );
      return {
        ...a,
        ...old,
        video: old.video,
        quotedPost: old.quotedPost,
        episode: old.episode,
        speech: undefined,
        speechSeconds: undefined,
        inserts: old.inserts,
        headings: old.headings,
        codeBlocks: old.codeBlocks,
        syntax: old.syntax,
        author: old.author,
        image: old.image,
        attachments: old.attachments,
        rss: undefined,
        reading: a.reading?.revision === revision ? a.reading : undefined,
      };
    };
  }
  article(id: string, revision?: number): Article {
    if (!revision)
      return need(this.get("articles", id), "記事が見つかりません", 404);
    return this.articles([{ articleId: id, revision }])(id, revision);
  }
  all<K extends Kind>(kind: K): Item<K>[] {
    return this.rows(
      "SELECT body FROM library WHERE kind=? AND body IS NOT NULL ORDER BY seq DESC",
      kind,
    ).map((r) => JSON.parse(r.body));
  }
  put<K extends Kind>(kind: K, value: Item<K>): void {
    if (kind === "articles") {
      if (!this.db.isTransaction)
        return this.atomic(() => this.put(kind, value));
      indexReading(this, value as Article);
    }
    this.run(
      "REPLACE INTO library(kind,id,body) VALUES(?,?,?)",
      kind,
      value.id,
      JSON.stringify(value),
    );
  }
  remove(kind: Kind, id: string) {
    this.run("REPLACE INTO library(kind,id,body) VALUES(?,?,NULL)", kind, id);
  }
  changes(after: number, pageBytes = 4 * 1024 * 1024): Snapshot {
    const cursor = this.one("SELECT coalesce(max(seq),0) n FROM library").n;
    const reset = !after || after > cursor;
    const result: Snapshot = {
      cursor,
      reset,
      settings: this.settings,
      deleted: [],
      articles: [],
      sources: [],
      messages: [],
      issues: [],
      proposals: [],
      deliveries: [],
    };
    // Advance only past records included in this response. Keep a whole
    // record together, even if a single record exceeds the page target.
    const rows = this.db.prepare(
      "SELECT seq,kind,id,body FROM library WHERE seq>? ORDER BY seq",
    );
    let bytes = 0;
    let last = 0;
    for (const row of rows.iterate(reset ? 0 : after)) {
      const kind = row.kind as Kind;
      const id = row.id as string;
      const body = row.body as string | null;
      bytes += Buffer.byteLength(body ?? id) + 64;
      if (last && bytes > pageBytes) {
        result.cursor = last;
        result.more = true;
        break;
      }
      last = Number(row.seq);
      if (body) result[kind].push(JSON.parse(body));
      else if (!reset) result.deleted.push({ kind, id });
    }
    for (const kind of kinds) result[kind].reverse();
    result.deleted.reverse();
    return result;
  }
  index(a: Article) {
    this.run("INSERT OR IGNORE INTO search_keys(id) VALUES(?)", a.id);
    this.run(
      "INSERT OR REPLACE INTO search(rowid,id,body) VALUES((SELECT doc FROM search_keys WHERE id=?),?,?)",
      a.id,
      a.id,
      normalize([a.title, a.source, ...a.tags, ...a.paragraphs].join("\n")),
    );
  }
  find(
    q: string,
    folder?: string,
    options: {
      scope?: "unread" | "read" | "saved" | "starred" | "podcast";
      allowSource?: (source: Source) => boolean;
      include?: (article: Article, source: Source) => boolean;
      limit?: number;
    } = {},
  ) {
    const text = normalize(q);
    const fts = Array.from(text).length >= 3;
    const allowed = new Map(
      this.all("sources")
        .filter(
          (s) =>
            (folder === undefined ||
              s.folder === folder ||
              s.extraFolders?.includes(folder)) &&
            (!options.allowSource || options.allowSource(s)),
        )
        .map((s) => [s.id, s]),
    );
    if (!allowed.size) return [];
    // Scope and order IDs before reading article bodies. A blank query can
    // walk the date index directly without visiting the full-text index.
    const match = !text
      ? ""
      : fts
        ? "AND search MATCH ?"
        : "AND instr(search.body,?)>0";
    const args: SQLInputValue[] = [JSON.stringify([...allowed.keys()])];
    if (text) args.push(fts ? '"' + text.replaceAll('"', '""') + '"' : text);
    const limit = options.limit ?? -1;
    const scope =
      options.scope &&
      {
        unread: "json_extract(l.body,'$.read')=0",
        read: "json_extract(l.body,'$.read')=1",
        saved: "json_extract(l.body,'$.saved')=1",
        starred: "json_extract(l.body,'$.level')='star'",
        podcast: "json_extract(l.body,'$.episode') IS NOT NULL",
      }[options.scope];
    // RSS checks article-level delivery policy. Page the bodies for that
    // case so excluded entries cannot consume its result limit.
    const matches = this.rows<{ id: string }>(
      `SELECT h.id FROM headlines h
        ${text ? "JOIN search ON search.id=h.id" : "INDEXED BY by_date"}
        ${scope ? "JOIN library l ON l.kind='articles' AND l.id=h.id" : ""}
        WHERE h.source IN (SELECT value FROM json_each(?)) ${match} ${scope ? "AND " + scope : ""}
        ORDER BY h.published DESC,h.id LIMIT ?`,
      ...args,
      options.include ? -1 : limit,
    );
    const result: Article[] = [];
    const pageSize = 200;
    for (let start = 0; start < matches.length; start += pageSize) {
      const page = matches.slice(start, start + pageSize);
      const articles = this.many(
        "articles",
        page.map((hit) => hit.id),
      );
      for (const { id } of page) {
        const article = articles.get(id);
        if (!article) continue;
        const source = allowed.get(article.sourceId);
        if (source && (!options.include || options.include(article, source)))
          result.push(article);
        if (result.length === limit) return result;
      }
    }
    return result;
  }
}
export function openStore() {
  const path = process.env.YOMU_DB || ".local/yomu.sqlite";
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const key = process.env.YOMU_KEY;
  if (process.env.NODE_ENV === "production")
    need(key && key.length >= 40, "YOMU_KEY が必要です");
  if (!key && !existsSync(path + ".key"))
    writeFileSync(path + ".key", token(), { mode: 0o600, flag: "wx" });
  return new Store(
    path,
    Buffer.from(digest(key || readFileSync(path + ".key", "utf8")), "hex"),
  );
}
