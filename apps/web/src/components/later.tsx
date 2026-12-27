import { ArrowRight, Check, Link2, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";

import { op, title } from "../lib/library";
import type { Article, Settings } from "../lib/library";
import { providerLabel } from "../lib/provider";
import { persistEdits, request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import type { Reader } from "../lib/view";
import { Sheet, useAction } from "./common";
import { Action, IconButton } from "./ui/controls";
import { KeyHint } from "./ui/shortcut";

export function LaterBar() {
  const { open, results, navigate, place } = useReader();
  return (
    <div className="later-bar">
      <button type="button" onClick={() => open({ kind: "later" })}>
        <Link2 />
        URL を追加
        <KeyHint name="link" />
      </button>
      {results.length > 0 && !place.item && (
        <button
          type="button"
          onClick={() => navigate({ view: "saved", item: results[0].id })}
        >
          読み始める
        </button>
      )}
      <IconButton
        label="自動保存と AI の設定"
        onClick={() => open({ kind: "automation" })}
      >
        <SlidersHorizontal />
      </IconButton>
    </div>
  );
}

export function SaveLink() {
  const { navigate, preview, library } = useReader();
  const [url, setUrl] = useState(
    preview ? (library.articles[0]?.url ?? "") : ""
  );
  const { busy, notice, run } = useAction();
  return (
    <Sheet title="あとで読むに追加">
      <form
        className="later-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const saved = await request<Article>("later", { url: url.trim() });
            await sync();
            navigate({ view: "saved", item: saved.id });
          });
        }}
      >
        <label>
          記事の URL
          <input
            type="url"
            value={url}
            required
            maxLength={2048}
            placeholder="https://"
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <p>
          {preview
            ? "デモでは一覧にある記事の URL だけを使えます。"
            : "公開ページの本文を保存します。このサイトの購読は開始しません。"}
        </p>
        {library.settings.later?.provider && (
          <p>
            保存した本文の抜粋を{" "}
            {providerLabel(library.settings.later.provider)}{" "}
            に送って要点を作ります。
          </p>
        )}
        {notice}
        <Action primary type="submit" disabled={busy || !url.trim()}>
          {busy ? "取得中…" : "あとで読むに追加"}
        </Action>
      </form>
    </Sheet>
  );
}

export function LaterSettings() {
  const { library, open, notify, preview } = useReader();
  const { providers, later, enabled } = library.settings;
  const providerHelp = providers.length
    ? "有効にすると、これから手動・自動で保存する記事の冒頭最大 8,000 文字を選んだ接続先に送ります。利用料が発生する場合があります。"
    : "ホストに AI の接続先を設定すると利用できます。";
  const [minimum, setMinimum] = useState(later?.minimum ?? 0);
  const [provider, setProvider] = useState(later?.provider ?? "");
  const { busy, notice, run } = useAction();
  return (
    <Sheet title="自動保存と AI">
      <div className="later-form">
        <label>
          RSS の新着から自動で追加
          <select
            value={minimum}
            onChange={(e) =>
              setMinimum(
                Number(e.target.value) as NonNullable<
                  Settings["later"]
                >["minimum"]
              )
            }
          >
            <option value={0}>手動で追加する</option>
            <option value={80}>厳選する（80 点以上）</option>
            <option value={55}>幅広く拾う（55 点以上）</option>
          </select>
        </label>
        <p>
          保存や評価の履歴をもとにサーバー内で判定します。1 回の取得につき上位 3
          件まで。{!enabled && "設定で関心の学習を有効にすると動きます。"}
        </p>
        <label>
          保存した記事の要点・話題・質問例
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="">作成しない</option>
            {providers.map((id) => (
              <option key={id} value={id}>
                {preview ? "デモ用の回答例" : providerLabel(id)}
              </option>
            ))}
          </select>
        </label>
        <p>{preview ? "デモでは外部に送信されません。" : providerHelp}</p>
        {notice}
        <Action
          primary
          disabled={busy}
          onClick={() =>
            run(async () => {
              await request(
                "settings",
                { later: { minimum, provider } },
                "PUT"
              );
              await sync();
              open();
              notify("あとで読むの設定を保存しました");
            })
          }
        >
          設定を保存
        </Action>
      </div>
    </Sheet>
  );
}

function useBriefRefresh(article: Article) {
  const state = article.reading?.brief?.status;
  const pending =
    article.saved &&
    (article.content === "queued" ||
      article.content === "fetching" ||
      state === "queued" ||
      state === "running");
  useEffect(() => {
    if (!pending) {
      return;
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void sync();
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [pending]);
}

export function Brief({ article }: { article: Article }) {
  const { open } = useReader();
  const brief = article.reading?.brief;
  useBriefRefresh(article);
  if (
    !brief ||
    (!article.saved && article.reading?.revision !== article.revision)
  ) {
    return null;
  }
  return (
    <details className="later-brief" key={article.id}>
      <summary>
        {
          {
            ready: "要点と質問",
            queued: "要点を準備中",
            running: "要点を準備中",
            failed: "要点を作成できませんでした",
          }[brief.status]
        }
      </summary>
      {brief.status === "ready" ? (
        <>
          <p>{brief.summary}</p>
          <small>{brief.topics?.join(" ・ ")}</small>
          {brief.questions?.map((question) => (
            <button
              type="button"
              key={question}
              onClick={() => open({ kind: "chat", article, question })}
            >
              {question}
              <ArrowRight />
            </button>
          ))}
        </>
      ) : (
        <p>
          {brief.status === "failed"
            ? "接続先と送信許可を確認してください。本文はそのまま読めます。"
            : "保存した記事の冒頭から要点と質問例を作成しています。"}
        </p>
      )}
    </details>
  );
}

function following(results: Article[], article: Article) {
  const index = results.findIndex((row) => row.id === article.id);
  return results[index + 1] ?? (results.length > 1 ? results[0] : undefined);
}
export async function finishArticle(
  { navigate, results, notify }: Reader,
  article: Article
) {
  const next = following(results, article);
  const operations = [op(article, "archive", true)];
  if (!(await persistEdits(operations))) {
    return;
  }
  navigate({ view: "saved", item: next?.id }, true);
  if (!next) {
    notify("あとで読むをすべて読み終えました");
  }
}
export function FinishLater({ article }: { article: Article }) {
  const reader = useReader();
  const next = following(reader.results, article);
  return (
    <button
      type="button"
      className="finish-later"
      onClick={() => finishArticle(reader, article)}
    >
      <span>
        <Check />
        {next ? "読み終えて次へ" : "読み終える"}
        <KeyHint name="finish" />
      </span>
      {next && <strong>{title(next.title)}</strong>}
    </button>
  );
}
