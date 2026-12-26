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
  "pages",
  "messages",
  "proposals",
  "deliveries",
] as const;
type Kind = (typeof kinds)[number];
type Item<K extends Kind> = Snapshot[K][number];
const route = { enabled: false, mode: "edition", filter: "picks" } as const;
export const defaults: Settings = {
  enabled: true,
  days: 21,
  searches: [],
  times: ["07:30", "12:15", "18:30"],
  weekdays: [1, 2, 3, 4, 5],
  zone: "Asia/Tokyo",
  email: route,
  webhook: { enabled: false, mode: "instant", filter: "stars" },
  providers: [],
};
export class Store {
  db: DatabaseSync;
  key: Buffer;
  now = () => Date.now();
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
    this.db.exec(
      readFileSync(
        new URL("../../db/migrations/001.sql", import.meta.url),
        "utf8",
      ),
    );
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
    this.run(
      "INSERT OR IGNORE INTO series VALUES ('main',0,?,NULL)",
      this.now(),
    );
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args);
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
  all<K extends Kind>(kind: K): Item<K>[] {
    return this.rows(
      "SELECT body FROM library WHERE kind=? AND body IS NOT NULL ORDER BY seq DESC",
      kind,
    ).map((r) => JSON.parse(r.body));
  }
  put<K extends Kind>(kind: K, value: Item<K>) {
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
  changes(after: number): Snapshot {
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
      pages: [],
      proposals: [],
      deliveries: [],
    };
    for (const row of this.rows(
      "SELECT * FROM library WHERE seq>? ORDER BY seq DESC",
      reset ? 0 : after,
    )) {
      const kind = row.kind as Kind;
      if (row.body) result[kind].push(JSON.parse(row.body));
      else if (!reset) result.deleted.push({ kind, id: row.id });
    }
    return result;
  }
  article(id: string, revision?: number): Article {
    const current = need(this.get("articles", id), "記事が見つかりません", 404);
    if (!revision || current.revision === revision) return current;
    return {
      ...current,
      ...JSON.parse(
        need(
          this.one(
            "SELECT body FROM revisions WHERE id=? AND version=?",
            id,
            revision,
          ),
          "版が見つかりません",
          404,
        ).body,
      ),
    };
  }
  index(a: Article) {
    this.run("DELETE FROM search WHERE id=?", a.id);
    this.run(
      "INSERT INTO search VALUES(?,?)",
      a.id,
      normalize([a.title, a.source, ...a.tags, ...a.paragraphs].join("\n")),
    );
  }
  find(q: string, folder?: string) {
    const text = normalize(q);
    const where =
      text.length >= 3 && Array.from(text).length >= 3
        ? "search MATCH ?"
        : "instr(search.body,?)>0";
    const args = where.startsWith("search")
      ? ['"' + text.replaceAll('"', '""') + '"']
      : [text];
    const allowed = new Set(
      this.all("sources")
        .filter(
          (s) =>
            folder === undefined ||
            s.folder === folder ||
            s.extraFolders?.includes(folder),
        )
        .map((s) => s.id),
    );
    return this.rows(
      "SELECT library.body FROM search JOIN library ON library.kind='articles' AND library.id=search.id WHERE " +
        where,
      ...args,
    )
      .map((r) => JSON.parse(r.body) as Article)
      .filter((a) => allowed.has(a.sourceId))
      .sort((a, b) => b.published - a.published);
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
