import { Popover } from "@base-ui/react/popover";
import { matchesKeyboardEvent } from "@tanstack/react-hotkeys";
import { Check, CodeXml, Copy, Languages, Pilcrow } from "lucide-react";
import { useState, useRef, useEffect, useEffectEvent } from "react";
import type * as React from "react";

import type {
  AIProfile,
  Article,
  Settings,
  TranslationProgress,
} from "../lib/library";
import { modes, displayAt } from "../lib/place";
import type { Mode, Place } from "../lib/place";
import { usePreferred, profileFor, providerTitle } from "../lib/provider";
import { request, errorText } from "../lib/session";
import { commands, shortcuts, withKey } from "../lib/shortcuts";
import { useReader } from "../lib/view";
import { MarkedText } from "./notebook";
import { Action, IconButton } from "./ui/controls";
import { KeyHint } from "./ui/shortcut";

function preparedTranslation(article: Article, assigned?: AIProfile) {
  const { rss } = article;
  return rss?.translation &&
    (!assigned ||
      (assigned.provider === rss.provider &&
        assigned.model === rss.model &&
        assigned.reasoning === rss.reasoning))
    ? rss
    : undefined;
}
function useDestination(settings: Settings, article: Article) {
  const preferred = usePreferred("translation");
  const assigned = profileFor(settings, "translation");
  const prepared = preparedTranslation(article, assigned);
  const provider = prepared?.provider ?? preferred;
  const model = assigned?.provider === provider ? assigned.model : "";
  const source = JSON.stringify([
    article.id,
    article.revision,
    provider,
    model,
    assigned?.reasoning,
  ]);
  return { provider, model, prepared, source };
}
// Reopening a highlight is a local preview, independent of the current AI profile.
function savedPassage(article: Article, id?: string, paragraph?: string) {
  if (!id) {
    return;
  }
  const mark = article.highlights?.find(
    (h) =>
      h.id === id &&
      h.revision === article.revision &&
      String(h.paragraph) === paragraph
  );
  if (mark?.translation) {
    return {
      single: mark.paragraph,
      lines: { [mark.paragraph]: mark.translation },
    };
  }
}
function nextAction(
  status: TranslationProgress["status"],
  allowRetry: boolean
) {
  if (status !== "failed" && status !== "paused") {
    return "poll";
  }
  if (!allowRetry) {
    throw new Error("翻訳が中断されました");
  }
  return status === "failed" ? "retry" : "resume";
}
function paragraphUnavailable(
  article: Article,
  index: number,
  provider?: string
) {
  if (article.codeBlocks?.[index] !== undefined) {
    return "コードは原文のまま表示します";
  }
  if (!provider) {
    return "翻訳にはサーバーで AI 接続先を設定してください。";
  }
}

function parallelByDefault(article: Article) {
  return article.saved && article.reading?.parallel;
}
function displayMode(article: Article, place: Place, provider: string): Mode {
  if (!provider || !article.paragraphs.length) {
    return "original";
  }
  if (place.translation) {
    return modes.find((mode) => mode === place.translation) ?? "original";
  }
  if (place.mark || place.p) {
    return "original";
  }
  return parallelByDefault(article) ? "bilingual" : "original";
}

function singleIndex(article: Article, place: Place, provider: string) {
  const index = Number(place.translation?.split("-")[1]);
  if (
    article.paragraphs[index] &&
    !paragraphUnavailable(article, index, provider)
  ) {
    return index;
  }
}

interface Progress {
  source: string;
  lines: Record<number, string>;
  done: number;
  error?: { target: number; text: string };
}
function emptyProgress(source: string): Progress {
  return { source, lines: {}, done: 0 };
}
type TranslationSource = ReturnType<typeof useDestination>;

async function* translationPages(
  article: Article,
  destination: TranslationSource,
  target: number,
  retry: boolean,
  signal: AbortSignal
): AsyncGenerator<TranslationProgress> {
  // The host returns the existing durable job for this article, revision, profile and target.
  let page = await request<TranslationProgress>("translation-jobs", {
    action: "start",
    articleId: article.id,
    revision: article.revision,
    provider: destination.provider,
    model: destination.model || undefined,
    paragraph: target < 0 ? undefined : target,
  });
  let allowRetry = retry;
  while (!signal.aborted) {
    yield page;
    if (page.status === "ready" || signal.aborted) {
      return;
    }
    const action = nextAction(page.status, allowRetry);
    allowRetry = false;
    // Each poll needs the preceding response's cursor and job ID.
    // oxlint-disable-next-line no-await-in-loop
    page = await request<TranslationProgress>("translation-jobs", {
      id: page.id,
      action,
      after: page.done,
    });
  }
}

function mergePage(
  progress: Progress,
  page: TranslationProgress,
  target: number
): Progress {
  const lines = { ...progress.lines };
  for (const [i, text] of page.paragraphs.entries()) {
    lines[page.start + i] = text;
  }
  return {
    source: progress.source,
    lines,
    done: target < 0 ? page.done : progress.done,
  };
}

// Switching between Japanese and parallel reading keeps the same subscription.
// Leaving stops this tab's polling only. The server keeps the job.
function useJob(
  article: Article,
  destination: TranslationSource,
  target?: number
) {
  const { source } = destination;
  const [progress, setProgress] = useState(() => emptyProgress(source));
  const [retry, setRetry] = useState<{ source: string; target?: number }>();
  const consumed = useRef<typeof retry>(undefined);
  if (progress.source !== source) {
    setProgress(emptyProgress(source));
  }

  const start = useEffectEvent(
    async (index: number, signal: AbortSignal, resume: boolean) => {
      try {
        for await (const page of translationPages(
          article,
          destination,
          index,
          resume,
          signal
        )) {
          if (!signal.aborted) {
            setProgress((prev) => mergePage(prev, page, index));
          }
        }
      } catch (error_) {
        if (!signal.aborted) {
          setProgress((prev) => ({
            ...prev,
            error: { target: index, text: errorText(error_) },
          }));
        }
      }
    }
  );
  const complete =
    target === -1
      ? progress.done >= article.paragraphs.length
      : target === undefined || progress.lines[target] !== undefined;
  useEffect(() => {
    // Back/forward can reopen a paused translation. Only a click may resume it.
    const requested = consumed.current === retry ? undefined : retry;
    consumed.current = retry;
    if (target === undefined || complete) {
      return;
    }
    const controller = new AbortController();
    void start(
      target,
      controller.signal,
      requested?.source === source && requested.target === target
    );
    return () => controller.abort();
  }, [source, target, complete, retry]);
  const error =
    progress.error?.target === target ? progress.error?.text : undefined;
  return {
    lines: progress.lines,
    next: progress.done,
    busy: !complete && !error,
    error,
    more: () => {
      setProgress({ ...progress, error: undefined });
      setRetry({ source, target });
    },
    reset: () => {
      setProgress(emptyProgress(source));
      setRetry({ source });
    },
  };
}

export function useTranslation(article: Article) {
  const { library, notify, place, navigate } = useReader();
  const destination = useDestination(library.settings, article);
  const { provider, prepared } = destination;
  const saved = place.translation
    ? undefined
    : savedPassage(article, place.mark, place.p);
  const mode = displayMode(article, place, provider);
  const single = saved?.single ?? singleIndex(article, place, provider);
  const cached = saved?.lines ?? prepared?.translation;
  const target = mode === "original" ? single : -1;
  const job = useJob(article, destination, cached ? undefined : target);
  function show(translation: Place["translation"]) {
    if (!provider && translation !== "original") {
      notify("翻訳にはサーバーで AI 接続先を設定してください。");
      return;
    }
    navigate(displayAt(place, article, { translation }));
  }
  function toggle(index: number) {
    if (single === index) {
      show("original");
      return;
    }
    const reason = paragraphUnavailable(article, index, provider);
    if (reason) {
      notify(reason);
    } else {
      show(`paragraph-${index}`);
    }
  }
  return {
    ...job,
    mode,
    single,
    lines: cached ?? job.lines,
    change: show,
    toggle,
    prepared: Boolean(prepared),
    provider,
    total: article.paragraphs.length,
  };
}
type Reading = ReturnType<typeof useTranslation>;

function Destination({ reading }: { reading: Reading }) {
  const { preview, library } = useReader();
  const { provider } = reading;
  if (preview) {
    return <p>デモ用の訳文です。本文は外部に送信されません。</p>;
  }
  if (!provider) {
    return <p>AI の設定で翻訳プロファイルを選んでください。</p>;
  }
  return (
    <p>
      {reading.prepared ? "翻訳済み" : "翻訳"} ·{" "}
      {providerTitle(library.settings, "translation", provider)}
    </p>
  );
}

export function TranslationMenu({
  reading,
  current,
  triggerRef,
}: {
  reading: Reading;
  current: () => number;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const { mode, single, change, toggle, provider } = reading;
  const [open, setOpen] = useState(false);
  const paragraph = useRef(0);
  const select = (name: Mode | "translate") => {
    setOpen(false);
    if (name === "translate") {
      toggle(single ?? paragraph.current);
    } else {
      change(name);
    }
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        ref={triggerRef}
        className="ib"
        aria-label={withKey("翻訳と本文の表示", "viewMenu")}
        title={withKey("翻訳と本文の表示", "viewMenu")}
        onPointerDown={() => {
          paragraph.current = current();
        }}
        onKeyDown={() => {
          paragraph.current = current();
        }}
      >
        <Languages />
        <KeyHint name="viewMenu" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="translation-position"
        >
          <Popover.Popup
            onKeyDown={(event) => {
              if (event.defaultPrevented || event.repeat) {
                return;
              }
              const key = ([...modes, "translate"] as const).find((name) =>
                matchesKeyboardEvent(event.nativeEvent, shortcuts[name])
              );
              if (key) {
                event.preventDefault();
                select(key);
              }
            }}
            className="translation-menu"
            aria-label="翻訳と本文の表示"
          >
            {modes.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={mode === name && single === undefined}
                disabled={name !== "original" && !provider}
                onClick={() => select(name)}
              >
                <Check />
                {commands[name]}
                <KeyHint name={name} />
              </button>
            ))}
            <button
              type="button"
              aria-pressed={single !== undefined}
              disabled={!provider}
              onClick={() => select("translate")}
            >
              <Pilcrow />
              {single === undefined ? commands.translate : "段落の訳を隠す"}
              <KeyHint name="translate" />
            </button>
            <Destination reading={reading} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
export function TranslationStatus({ reading }: { reading: Reading }) {
  const { mode, busy, error, next, single } = reading;
  if (busy) {
    const progress = single === undefined ? [next ?? 0, reading.total] : [0, 1];
    return (
      <output className="translation-status">
        翻訳中　{progress.join(" / ")}
      </output>
    );
  }
  if (!error || (mode === "original" && single === undefined)) {
    return null;
  }
  return (
    <div className="translation-status danger" role="alert">
      {error}
      <Action variant="outline" onClick={() => reading.more()}>
        翻訳を再開
      </Action>
    </div>
  );
}
function hasTranslationMark(article: Article, index: number, line: string) {
  return article.highlights?.some(
    (h) =>
      h.revision === article.revision &&
      h.paragraph === index &&
      h.translation === line
  );
}
function showBoth(index: number, reading?: Reading) {
  return reading?.mode === "bilingual" || reading?.single === index;
}

function CopyCode({ text }: { text: string }) {
  const { notify } = useReader();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      notify("コピーできませんでした。コードを選択してコピーしてください。");
    }
  }
  return (
    <IconButton
      label={copied ? "コピーしました" : "コードをコピー"}
      onClick={copy}
    >
      {copied ? <Check /> : <Copy />}
    </IconButton>
  );
}

interface ParagraphProps {
  article: Article;
  text: string;
  index: number;
  cited: boolean;
  reading?: Reading;
}

export function Paragraph(props: ParagraphProps) {
  const language = props.article.codeBlocks?.[props.index];
  return language === undefined ? (
    <Prose {...props} />
  ) : (
    <CodeBlock {...props} language={language} />
  );
}

function CodeBlock({
  article,
  index,
  text,
  cited,
  language,
}: ParagraphProps & { language: string }) {
  return (
    <div className="passage article-code">
      <div className="code-tools">
        <CodeXml aria-hidden="true" />
        <span>{language || "コード"}</span>
        <CopyCode text={text} />
      </div>
      <pre
        dir="ltr"
        data-index={index}
        data-paragraph={index}
        data-translated="false"
        className={cited ? "cited" : ""}
      >
        <code>
          <MarkedText
            article={article}
            index={index}
            text={text}
            spans={article.syntax?.[index]}
          />
        </code>
      </pre>
    </div>
  );
}

const headingTags = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function proseElement(article: Article, index: number) {
  const rank = article.headings?.[index];
  return { rank, Tag: (rank && headingTags[rank - 1]) || ("p" as const) };
}

function Prose({ article, text, index, cited, reading }: ParagraphProps) {
  const { rank, Tag } = proseElement(article, index);
  const line = reading?.lines[index];
  const translated = reading?.mode === "translated" && line;
  const both = showBoth(index, reading);
  return (
    <div className="passage" data-index={index} data-heading={rank}>
      <Tag
        dir="auto"
        data-paragraph={index}
        data-translated={Boolean(translated)}
        className={cited ? "cited" : ""}
      >
        <MarkedText
          article={article}
          index={index}
          text={translated || text}
          translated={Boolean(translated)}
        />
      </Tag>
      {both &&
        line &&
        (line !== text || hasTranslationMark(article, index, line)) && (
          <Tag lang="ja" className="translation" data-translated="true">
            <MarkedText
              article={article}
              index={index}
              text={line}
              translated
            />
          </Tag>
        )}
    </div>
  );
}
