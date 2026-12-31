import { Popover } from "@base-ui/react/popover";
import {
  Check,
  ChevronDown,
  CodeXml,
  Copy,
  Languages,
  Pilcrow,
} from "lucide-react";
import { useState, useRef, useEffect, useEffectEvent } from "react";

import type {
  AIProfile,
  Article,
  Settings,
  TranslationProgress,
} from "../lib/library";
import { usePreferred, profileFor, providerTitle } from "../lib/provider";
import { request } from "../lib/session";
import { commands, matchKey } from "../lib/shortcuts";
import { useReader } from "../lib/view";
import { useAction } from "./common";
import { MarkedText } from "./notebook";
import { IconButton } from "./ui/controls";
import { KeyHint } from "./ui/shortcut";

const modes = ["original", "bilingual", "translated"] as const;
type Mode = (typeof modes)[number];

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
interface TranslationView {
  showSaved: boolean;
  mode: Mode;
  single?: number;
  manual: Record<number, string>;
  cursor?: number;
}
function initialView(source: string): TranslationView & { source: string } {
  return { source, mode: "original", manual: {}, cursor: 0, showSaved: true };
}
// Keep the article mounted. Partial translations and late replies belong to one model.
function useTranslationView(source: string) {
  const [view, setView] = useState(() => initialView(source));
  if (view.source !== source) {
    setView(initialView(source));
  }
  function update(fields: Partial<TranslationView>) {
    setView((current) =>
      current.source === source
        ? { ...current, ...fields, showSaved: false }
        : current
    );
  }
  return { ...view, update };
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

function useSharedReading(source: string, article: Article, start: () => void) {
  const { place } = useReader();
  const opened = useRef("");
  const begin = useEffectEvent(() => {
    if (
      article.saved &&
      article.reading?.parallel &&
      article.paragraphs.length > 0 &&
      !place.mark &&
      !place.revision &&
      !place.p
    ) {
      start();
    }
  });
  useEffect(() => {
    if (opened.current !== source) {
      opened.current = source;
      begin();
    }
  }, [source]);
}

export function useTranslation(article: Article) {
  const { library, notify, place } = useReader();
  const { provider, model, prepared, source } = useDestination(
    library.settings,
    article
  );
  const { mode, single, manual, cursor, update, showSaved } =
    useTranslationView(JSON.stringify([source, place.mark]));
  const saved = showSaved
    ? savedPassage(article, place.mark, place.p)
    : undefined;
  const cached =
    prepared?.provider === provider ? prepared?.translation : undefined;
  const lines = cached ?? manual;
  const next = cached ? undefined : cursor;
  const { run, busy, error } = useAction();

  const generation = useRef("");
  useEffect(() => {
    generation.current = JSON.stringify([source, place.mark]);
    return () => {
      generation.current = "";
    };
  }, [source, place.mark]);
  function load(start: number, only: boolean, retry = false) {
    if (!provider) {
      notify("翻訳にはサーバーで AI 接続先を設定してください。");
      return;
    }
    void run(async () => {
      const active = generation.current;
      const first = await request<TranslationProgress>("translation-jobs", {
        action: "start",
        articleId: article.id,
        revision: article.revision,
        provider,
        model: model || undefined,
        paragraph: only ? start : undefined,
      });
      const combined = { ...manual };
      async function follow(
        page: TranslationProgress,
        allowRetry: boolean
      ): Promise<void> {
        if (generation.current !== active) {
          return;
        }
        for (const [i, text] of page.paragraphs.entries()) {
          combined[page.start + i] = text;
        }
        const advance = page.status === "ready" ? undefined : page.done;
        update({ manual: { ...combined }, cursor: only ? cursor : advance });
        if (page.status === "ready") {
          return;
        }
        const action = nextAction(page.status, allowRetry);
        const pageAfter = await request<TranslationProgress>(
          "translation-jobs",
          { id: page.id, action, after: page.done }
        );
        return follow(pageAfter, false);
      }
      await follow(first, retry);
    });
  }
  function change(value: Mode) {
    if (value !== "original" && busy && single !== undefined) {
      return;
    }
    if (!provider && value !== "original") {
      notify("翻訳にはサーバーで AI 接続先を設定してください。");
      return;
    }
    update({ mode: value, single: undefined });
    if (value !== "original" && next === 0) {
      load(0, false);
    }
  }
  useSharedReading(source, article, () => {
    if (provider) {
      change("bilingual");
    }
  });

  function toggle(index: number) {
    const reason = paragraphUnavailable(article, index, provider);
    if (reason) {
      notify(reason);
      return;
    }
    if (busy && single !== undefined && single !== index) {
      return;
    }
    if (saved?.single === index || (single === index && lines[index])) {
      update({ mode: "original", single: undefined });
      return;
    }
    update({ mode: "original", single: index });
    if (!lines[index]) {
      load(index, true);
    }
  }
  return {
    mode,
    reset: () => {
      generation.current = crypto.randomUUID();
      update({ mode: "original", single: undefined, manual: {}, cursor: 0 });
    },
    prepared: Boolean(cached),
    single,
    lines,
    ...saved,
    change,
    toggle,
    provider,
    total: article.paragraphs.length,
    busy,
    error,
    next,
    more: () => load(single ?? next ?? 0, single !== undefined, true),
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
}: {
  reading: Reading;
  current: () => number;
}) {
  const { mode, single, change, toggle, busy, provider } = reading;
  const [open, setOpen] = useState(false);
  const paragraph = useRef(0);
  const translated = mode !== "original" || single !== undefined;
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
        className="ib translate-trigger"
        aria-label="翻訳と本文の表示"
        title="翻訳と本文の表示"
        data-active={translated}
        onPointerDown={() => {
          paragraph.current = current();
        }}
        onKeyDown={() => {
          paragraph.current = current();
        }}
      >
        <Languages />
        <span>{mode === "bilingual" ? "対訳" : "翻訳"}</span>
        <ChevronDown />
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
              const key = matchKey(event.nativeEvent, false);
              if (
                key === "original" ||
                key === "bilingual" ||
                key === "translated" ||
                key === "translate"
              ) {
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
                disabled={
                  name !== "original" &&
                  (!provider || (busy && single !== undefined))
                }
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
      <button
        type="button"
        className="link-action"
        onClick={() => reading.more()}
      >
        翻訳を再開
      </button>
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
