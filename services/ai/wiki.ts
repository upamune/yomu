import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Citation, Page, Proposal } from "../../packages/contracts/api.ts";
import { need, Store, normalize } from "../host/store.ts";
import {
  signal,
  rescore,
  apply,
  schedulePatch,
  configure,
} from "../host/library.ts";
export const citation = z.strictObject({
  articleId: z.string(),
  revision: z.int().positive(),
  paragraph: z.int().nonnegative(),
  quote: z.string().trim().min(1).max(8000),
});
export const patch = z.strictObject({
  pageId: z.string().optional(),
  title: z
    .string()
    .trim()
    .min(1)
    .max(150)
    .regex(/^[^/\\:\x00-\x1f]+$/),
  markdown: z.string().max(300000),
  base: z.int().nonnegative(),
  citations: z.array(citation).max(300),
});
export function verify(read: ReturnType<Store["articles"]>, c: Citation) {
  const a = read(c.articleId, c.revision);
  need(
    a.paragraphs[c.paragraph]?.includes(c.quote),
    "引用が本文と一致しません",
    409,
  );
  return a;
}
type Patch = z.infer<typeof patch>;
type Action =
  | { kind: "wiki"; edit: Patch }
  | { kind: "schedule"; settings: z.infer<typeof schedulePatch>; base: string }
  | { kind: "feedback"; target: string; value: "more" | "less"; base: number };
function record(
  db: Store,
  action: Action,
  proposal: Omit<Proposal, "id" | "kind">,
) {
  const result = { ...proposal, id: randomUUID(), kind: action.kind };
  db.run(
    "INSERT INTO pending VALUES(?,?,?)",
    result.id,
    JSON.stringify(action),
    db.now() + 86400000,
  );
  db.put("proposals", result);
  return result;
}
function conflicts(before: string, after: string) {
  const lines = after.split("\n");
  return before
    .split("\n")
    .filter(
      (x) =>
        x &&
        !lines.includes(x) &&
        /\d/.test(x) &&
        lines.some((y) => y.replace(/\d+/g, "#") === x.replace(/\d+/g, "#")),
    )
    .map((x) => "数値の変更を確認してください　" + x)
    .slice(0, 20);
}
export function propose(db: Store, body: unknown) {
  const edit = patch.parse(body);
  const page = edit.pageId
    ? need(db.get("pages", edit.pageId))
    : db.all("pages").find((p) => normalize(p.title) === normalize(edit.title));
  need((page?.version || 0) === edit.base, "既存ページと比較してください", 409);
  edit.pageId = page?.id || randomUUID();
  const read = db.articles(edit.citations);
  for (const c of edit.citations) verify(read, c);
  const before = page?.markdown || "";
  const warnings = conflicts(before, edit.markdown);
  if (!edit.citations.length) warnings.push("出典がありません");
  return record(
    db,
    { kind: "wiki", edit },
    {
      before,
      title: edit.title,
      after: edit.markdown,
      citations: edit.citations,
      warnings,
    },
  );
}
function schedule(db: Store) {
  const { times, weekdays, zone } = db.settings;
  return JSON.stringify({ times, weekdays, zone });
}
export function proposeSchedule(db: Store, body: unknown) {
  const base = schedule(db),
    settings = schedulePatch.parse(body);
  return record(
    db,
    { kind: "schedule", settings, base },
    {
      title: "定時便の変更",
      before: base,
      after: JSON.stringify({ ...JSON.parse(base), ...settings }),
      warnings: [],
      citations: [],
    },
  );
}
export function proposeFeedback(
  db: Store,
  target: string,
  value: "more" | "less",
) {
  const a = db.article(target);
  return record(
    db,
    { kind: "feedback", target, value, base: a.version },
    {
      title: a.title,
      before: a.reason,
      after: value === "more" ? "読みたい" : "今は違う",
      warnings: [],
      citations: [],
    },
  );
}
const links = (p: Page) =>
  [...p.markdown.matchAll(/\[\[([^\]\n]+)\]\]/g)].map((m) => normalize(m[1]));
function write(db: Store, edit: Patch) {
  const id = need(edit.pageId);
  const old = db.get("pages", id);
  need(
    (old?.version || 0) === edit.base,
    "ページが更新されています。もう一度比較してください",
    409,
  );
  need(
    !db
      .all("pages")
      .some((p) => p.id !== id && normalize(p.title) === normalize(edit.title)),
    "同じタイトルのページがあります",
    409,
  );
  const page: Page = {
    id,
    title: edit.title,
    markdown: edit.markdown,
    version: edit.base + 1,
    citations: edit.citations,
    backlinks: [],
  };
  db.run(
    "INSERT INTO edits VALUES(?,?,?,?)",
    id,
    page.version,
    JSON.stringify(page),
    db.now(),
  );
  db.put("pages", page);
  const pages = db.all("pages");
  const incoming = new Map<string, string[]>();
  const cited = new Set<string>();
  for (const p of pages) {
    for (const title of new Set(links(p))) {
      if (title === normalize(p.title)) continue;
      const ids = incoming.get(title) ?? [];
      ids.push(p.id);
      incoming.set(title, ids);
    }
    for (const c of p.citations) cited.add(c.articleId);
  }
  for (const p of pages) {
    const backlinks = (incoming.get(normalize(p.title)) ?? []).sort();
    if (backlinks.join() !== p.backlinks.join())
      db.put("pages", { ...p, backlinks });
  }
  const read = db.articles([...page.citations, ...(old?.citations ?? [])]);
  const checked = page.citations.map((c) => verify(read, c));
  for (const a of new Map(checked.map((a) => [a.id, a])).values())
    signal(db, a, "wiki", "wiki");
  for (const articleId of new Set(old?.citations.map((c) => c.articleId))) {
    if (!cited.has(articleId)) signal(db, read(articleId), "wiki");
  }
  rescore(db);
}
export function approve(db: Store, id: string, accept: boolean) {
  return db.atomic(() => {
    need(!id.startsWith("agent:"), "提案がありません", 404);
    const pending = need(
      db.one("SELECT * FROM pending WHERE id=?", id),
      "提案がありません",
      404,
    );
    if (accept) {
      need(pending.expires > db.now(), "提案が失効しています", 409);
      const action = JSON.parse(pending.action) as Action;
      switch (action.kind) {
        case "wiki":
          write(db, action.edit);
          break;
        case "schedule":
          need(action.base === schedule(db), "設定が更新されています", 409);
          configure(db, action.settings);
          break;
        case "feedback":
          need(
            action.base === db.article(action.target).version,
            "記事が更新されています",
            409,
          );
          apply(db, "owner", [
            {
              id,
              field: "feedback",
              target: action.target,
              value: action.value,
              base: action.base,
            },
          ]);
          break;
      }
    }
    db.run("DELETE FROM pending WHERE id=?", id);
    db.remove("proposals", id);
    return {};
  });
}
export function undo(db: Store, pageId: string, base: number) {
  return db.atomic(() => {
    const current = need(db.get("pages", pageId));
    need(base === current.version, "ページが更新されています", 409);
    const prev = db.one(
      "SELECT body FROM edits WHERE id=? AND version=?",
      pageId,
      base - 1,
    );
    const { title, markdown, citations } = prev
      ? JSON.parse(prev.body)
      : { title: current.title, markdown: "", citations: [] };
    write(db, { pageId, title, markdown, citations, base });
    return {};
  });
}
export function audit(db: Store) {
  const pages = db.all("pages");
  const titles = new Set(pages.map((p) => normalize(p.title)));
  const read = db.articles(pages.flatMap((p) => p.citations));
  return pages.map((p) => ({
    id: p.id,
    orphan: !p.backlinks.length && !links(p).length,
    missing: links(p).filter((t) => !titles.has(t)),
    invalid: p.citations.filter((c) => {
      try {
        verify(read, c);
        return false;
      } catch {
        return true;
      }
    }),
  }));
}
export function exportWiki(db: Store) {
  const files: Record<string, string> = {
    "AGENTS.md": "出典を保ち、変更は yomu で差分を承認してください。",
    "index.md": "# Wiki\n",
    "log.md": "# 変更履歴\n",
  };
  const pages = db.all("pages");
  const read = db.articles(pages.flatMap((p) => p.citations));
  for (const p of pages) {
    files["index.md"] += "- [[" + p.title + "]]\n";
    const refs = p.citations.map((c, i) => {
      const a = verify(read, c);
      const path = "raw/" + a.id + "/" + a.revision + ".md";
      files[path] =
        "# " +
        a.title +
        "\n" +
        a.url +
        "\n\n" +
        a.paragraphs.map((s, n) => s + " ^p" + n).join("\n\n");
      return (
        "[^" +
        (i + 1) +
        "]: [" +
        a.title +
        "](../../" +
        path +
        "#^p" +
        c.paragraph +
        ") " +
        c.quote
      );
    });
    files["wiki/topics/" + p.title + ".md"] =
      p.markdown + "\n\n" + refs.join("\n");
  }
  for (const r of db.rows("SELECT * FROM edits ORDER BY at"))
    files["log.md"] +=
      "- " +
      new Date(r.at).toISOString() +
      " " +
      JSON.parse(r.body).title +
      " v" +
      r.version +
      "\n";
  return { files };
}
