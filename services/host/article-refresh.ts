import { withNotes } from "./chapters.ts";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Article } from "../../packages/contracts/api.ts";
import { enabled } from "../ai/chat.ts";
import { savedRoute } from "../ai/profiles.ts";
import { regenerateTranslation } from "../ai/translation-jobs.ts";
import { manualSummary, pendingRss, rssProvider } from "./auto-read.ts";
import { checkIntake } from "./intake.ts";
import { cancelSavedTranslations } from "./later.ts";
import type { articleText } from "./parse.ts";
import { need, type Store } from "./store.ts";

export const refreshInput = z.strictObject({
  id: z.string().min(1).max(150),
  revision: z.int().positive(),
  action: z.enum(["expand", "extract", "generate", "summary", "transcribe"]),
});

// Called in a write transaction after the network and syntax work. Keep
// the feed fingerprint so polling an unchanged excerpt cannot undo a refresh.
export function applyPage(
  db: Store,
  a: Article,
  page: ReturnType<typeof articleText>,
  manual = false,
) {
  const { id, url, attachments, revision: old } = a;
  const { paragraphs, inserts, headings, codeBlocks, syntax, video } = page;
  need(
    !a.video?.starts.length || video?.starts.length,
    "書き起こしを取得できなかったため元の本文を残しました",
    422,
  );
  const image = page.image || a.image;
  const firstRead =
    manual && !a.paragraphs.length && db.get("sources", a.sourceId)?.single;
  const update = {
    title: firstRead && page.title ? page.title.slice(0, 500) : a.title,
    author: firstRead ? (page.author ?? a.author) : a.author,
    paragraphs,
    episode: page.episode && withNotes(page.episode, paragraphs),
    video,
    quotedPost: page.quotedPost,
    inserts,
    headings,
    codeBlocks,
    syntax,
    image,
  };
  if (
    manual &&
    (Object.keys(update) as (keyof typeof update)[]).every((key) =>
      isDeepStrictEqual(a[key], update[key]),
    )
  )
    return false;
  const revision = old + 1;
  const body = JSON.stringify({
    id,
    url,
    attachments,
    ...update,
    revision,
  });
  checkIntake(db, a.sourceId, 0, 1, Buffer.byteLength(body));
  const result = db.run(
    "INSERT INTO revisions(id,version,digest,body,at) SELECT id,?,digest,?,? FROM revisions WHERE id=? AND version=?",
    revision,
    body,
    db.now(),
    id,
    old,
  );
  need(result.changes, "元の版が見つかりません", 409);
  const pos = a.position;
  if (pos?.revision === old) {
    const original = a.paragraphs[pos.paragraph];
    const exact = paragraphs.indexOf(original);
    const index =
      exact >= 0
        ? exact
        : original
          ? paragraphs.findIndex((p) => p.startsWith(original.slice(0, 48)))
          : -1;
    if (index >= 0)
      a.position = {
        ...pos,
        paragraph: index,
        revision,
        offset: Math.min(pos.offset, paragraphs[index].length),
      };
  }
  if (manual) {
    // A user-requested fetch alone must not dispatch any new AI requests.
    cancelSavedTranslations(db, [id]);
    if (a.saved && a.reading) delete a.reading.brief;
    delete a.rss;
  } else if (a.rss) {
    const provider = rssProvider(db.settings, db.get("sources", a.sourceId));
    a.rss = provider ? { ...provider, status: "queued" } : undefined;
  }
  Object.assign(a, update, { revision, content: "full" });
  if (firstRead) db.run("UPDATE headlines SET title=? WHERE id=?", a.title, id);
  db.index(a);
  return true;
}

export function regenerate(
  db: Store,
  a: Article,
  action: "generate" | "summary",
) {
  need(a.paragraphs.length, "先に本文を再取得してください", 422);
  const settings = db.settings;
  const rss = rssProvider(settings, db.get("sources", a.sourceId));
  const saved = a.saved && a.reading && savedRoute(settings);
  const available = enabled(db);
  const check = (provider: string) =>
    need(
      available.some((p) => p === provider),
      "AI の接続先を確認してください",
      403,
    );
  need(
    !pendingRss(a) &&
      !["running", "queued"].includes(a.reading?.brief?.status ?? ""),
    "すでに生成中です",
    409,
  );
  if (action === "summary") {
    if (!a.rss && saved) {
      check(saved.provider);
      a.reading!.brief = { ...a.reading!.brief, ...saved, status: "queued" };
    } else {
      const summaryOnly = a.saved ? "laterSummary" : "rssSummary";
      const target = manualSummary(settings, summaryOnly);
      need(
        target.provider,
        "AI の設定で要約用のプロファイルを選んでください",
        409,
      );
      check(target.provider);
      a.rss = {
        provider: target.provider,
        ...a.rss,
        summaryOnly,
        summaryProvider: target.provider,
        summaryModel: target.model,
        status: "queued",
      };
    }
  } else if (rss) {
    check(rss.provider);
    check(rss.summaryProvider);
    a.rss = { ...rss, status: "queued" };
    if (a.saved && a.reading) delete a.reading.brief;
  } else {
    const translate = a.saved && regenerateTranslation(db, a);
    need(saved || translate, "AI の設定で要約や翻訳を有効にしてください", 409);
    if (saved) {
      check(saved.provider);
      a.reading!.brief = { ...saved, status: "queued" };
    }
    delete a.rss;
  }
  db.put("articles", a);
  return a;
}
