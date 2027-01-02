import {
  ArrowUp,
  Check,
  FileText,
  Link2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Select } from "@/components/ui/select";

import { op, title } from "../lib/library";
import type { Article, Settings } from "../lib/library";
import { withoutPanel } from "../lib/place";
import { generalProviders, profileFor, providerLabel } from "../lib/provider";
import { persistEdits, request, sync } from "../lib/session";
import { useReader, useDisclosure } from "../lib/view";
import type { Reader } from "../lib/view";
import { useAction } from "./common";
import { Action, IconButton } from "./ui/controls";
import { KeyHint } from "./ui/shortcut";

export function LaterBar() {
  const { open, results, navigate, place } = useReader();
  return (
    <div className="later-bar">
      <button type="button" onClick={() => open({ kind: "add", later: true })}>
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
        label="自動保存と要約"
        onClick={() => open({ kind: "aiSettings", section: "later" })}
      >
        <SlidersHorizontal />
      </IconButton>
    </div>
  );
}

export function LaterSettings({ onSaved }: { onSaved: () => void }) {
  const { library, notify, preview } = useReader();
  const { later, enabled } = library.settings;
  const providers = generalProviders(library.settings);
  const assigned = profileFor(library.settings, "laterSummary");
  const providerHelp = providers.length
    ? "有効にすると、これから手動・自動で保存する記事の冒頭最大 8,000 文字を選んだ接続先に送ります。利用料が発生する場合があります。"
    : "ホストに AI の接続先を設定すると利用できます。";
  const [minimum, setMinimum] = useState(later?.minimum ?? 0);
  const [provider, setProvider] = useState(later?.provider ?? "");
  const { busy, notice, run } = useAction();
  return (
    <div className="later-form">
      <label>
        RSS の新着から自動で追加
        <Select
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
        </Select>
      </label>
      <p>
        <SelectionLabel settings={library.settings} />1 回の取得につき上位 3
        件まで。{!enabled && "設定で関心の学習を有効にすると動きます。"}
      </p>
      <label>
        保存した記事の要点・話題・質問例
        <Select value={provider} onChange={(e) => setProvider(e.target.value)}>
          <option value="">作成しない</option>
          {assigned ? (
            <option value={provider || assigned.provider}>
              {assigned.name} · {providerLabel(assigned.provider)}
            </option>
          ) : (
            providers.map((id) => (
              <option key={id} value={id}>
                {preview ? "デモ用の回答例" : providerLabel(id)}
              </option>
            ))
          )}
        </Select>
      </label>
      <p>{preview ? "デモでは外部に送信されません。" : providerHelp}</p>
      {notice}
      <Action
        primary
        disabled={busy}
        onClick={() =>
          run(async () => {
            await request("settings", { later: { minimum, provider } }, "PUT");
            await sync();
            onSaved();
            notify("あとで読むの設定を保存しました");
          })
        }
      >
        設定を保存
      </Action>
    </div>
  );
}

function pendingState(state?: string) {
  return state === "queued" || state === "running";
}
function pendingSpeech(article: Article) {
  return article.speech === "running" || article.speech === "queued";
}
function useExpandExcerpt(article: Article) {
  const { preview, place, articlesById } = useReader();
  const { id, revision } = article;
  const expand =
    !preview &&
    place.item === id &&
    (!article.episode || Boolean(article.episode.transcriptUrl)) &&
    article.content === "partial" &&
    articlesById.get(id)?.revision === revision;
  useEffect(() => {
    if (!expand) {
      return;
    }
    const load = () => {
      if (navigator.onLine) {
        void request("article-refresh", { id, revision, action: "expand" })
          .then(() => sync())
          .catch(() => {
            // The excerpt stays readable when offline.
          });
      }
    };
    const timer = window.setTimeout(load, 300);
    window.addEventListener("online", load);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", load);
    };
  }, [expand, id, revision]);
}
function useBriefRefresh(article: Article) {
  const state = currentBrief(article)?.status;
  const fetching =
    article.content === "queued" || article.content === "fetching";
  const pending =
    pendingSpeech(article) ||
    fetching ||
    ((article.saved || Boolean(article.rss)) && pendingState(state));
  useEffect(() => {
    if (!pending) {
      return;
    }
    const timer = window.setInterval(
      () => {
        if (!document.hidden) {
          void sync();
        }
      },
      fetching ? 1500 : 4000
    );
    return () => window.clearInterval(timer);
  }, [pending, fetching]);
}

function briefLabel(brief: NonNullable<Article["rss"]>, translated: boolean) {
  if (brief.status === "ready") {
    return translated ? "要点と質問 · 翻訳済み" : "要点と質問";
  }
  if (brief.status === "failed") {
    return brief.summary
      ? "要点と質問 · 更新に失敗"
      : "要点を作成できませんでした";
  }
  return brief.summary ? "要約を更新中" : "要約を作成中";
}

function currentBrief(article: Article) {
  if (article.rss) {
    return article.rss;
  }
  if (article.saved || article.reading?.revision === article.revision) {
    return article.reading?.brief;
  }
}

type RefreshAction = "extract" | "generate" | "summary" | "transcribe";
export function useArticleRefresh(article: Article) {
  const { notify, navigate, place, open, tools, preview } = useReader();
  const { run, busy, notice } = useAction();
  const refresh = (action: RefreshAction) =>
    run(async () => {
      const updated = await request<Article>("article-refresh", {
        action,
        id: article.id,
        revision: article.revision,
      });
      await sync();
      if (action === "generate") {
        tools?.current?.resetTranslation();
      }
      if (updated.revision !== article.revision) {
        navigate(
          {
            ...withoutPanel(place),
            translation: undefined,
            item: article.id,
            revision: String(updated.revision),
            p: undefined,
            mark: undefined,
          },
          true
        );
        notify("本文を更新しました");
        return;
      }
      open();
      if (action === "extract") {
        tools?.current?.retryImages();
        notify("記事を再読み込みしました");
      } else {
        notify("生成を開始しました");
      }
    });
  return { refresh, disabled: busy || Boolean(preview), notice };
}

function refreshState(article: Article, disabled: boolean) {
  const brief = currentBrief(article);
  const blocked =
    disabled ||
    pendingSpeech(article) ||
    article.content === "queued" ||
    article.content === "fetching";
  return {
    brief,
    blocked,
    preparing:
      blocked ||
      !article.paragraphs.length ||
      ["running", "queued"].includes(brief?.status ?? ""),
    combined: article.saved || Boolean(article.rss?.translation),
  };
}

export function RefreshArticle({ article }: { article: Article }) {
  const { refresh, disabled, notice } = useArticleRefresh(article);
  const { blocked, brief, preparing, combined } = refreshState(
    article,
    disabled
  );
  return (
    <>
      {article.url && !article.episode && (
        <button
          type="button"
          className="row"
          disabled={blocked}
          onClick={() => refresh("extract")}
        >
          <RefreshCw />
          記事を再読み込み
        </button>
      )}
      <button
        type="button"
        className="row"
        disabled={preparing}
        onClick={() => refresh("summary")}
      >
        <FileText />
        {brief?.summary ? "要約を再生成" : "要約を作成"}
      </button>
      {combined && (
        <button
          type="button"
          className="row"
          disabled={preparing}
          onClick={() => refresh("generate")}
        >
          <Sparkles />
          要約と翻訳を再生成
        </button>
      )}
      {notice}
    </>
  );
}

function RetryBrief({ article }: { article: Article }) {
  const { refresh, disabled, notice } = useArticleRefresh(article);
  return (
    <>
      <button
        type="button"
        className="row"
        disabled={disabled}
        onClick={() => refresh("summary")}
      >
        <RefreshCw />
        要約を再試行
      </button>
      {notice}
    </>
  );
}

export function Brief({ article }: { article: Article }) {
  const { open } = useReader();
  const summary = useDisclosure(article, "summary");
  const brief = currentBrief(article);
  useExpandExcerpt(article);
  useBriefRefresh(article);
  if (!brief) {
    return null;
  }
  return (
    <details {...summary} className="later-brief" key={article.id}>
      <summary>{briefLabel(brief, Boolean(article.rss?.translation))}</summary>
      {brief.status === "failed" && <RetryBrief article={article} />}
      {brief.summary ? (
        <>
          <p>{brief.summary}</p>
          <small>{brief.topics?.join(" ・ ")}</small>
          {brief.questions?.map((question) => (
            <button
              type="button"
              key={question}
              title="AI に送信"
              onClick={() =>
                open({ kind: "chat", article, suggestion: question })
              }
            >
              {question}
              <ArrowUp />
            </button>
          ))}
        </>
      ) : (
        <p>
          {brief.status === "failed"
            ? "接続先と送信許可を確認してください。本文はそのまま読めます。"
            : "記事の冒頭から要点と質問例を作成しています。"}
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
  const operations = [op(article, { field: "archive", value: true })];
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

function SelectionLabel({ settings }: { settings: Settings }) {
  const p = profileFor(settings, "selection");
  if (!p) {
    return <>保存や評価の履歴をもとにサーバー内で判定します。</>;
  }
  return (
    <>
      記事の選別は {p.name}（Ollama
      Cloud）です。見出し・抜粋・関心スコア・同じ話題の既読有無を送信します。
    </>
  );
}
