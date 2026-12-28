import { Popover } from "@base-ui/react/popover";
import { Check, ChevronDown, Languages, Pilcrow } from "lucide-react";
import { useState, useRef } from "react";

import type { AIProfile, Article, Settings, Translation } from "../lib/library";
import {
  usePreferred,
  profileFor,
  providerLabel,
  providerTitle,
} from "../lib/provider";
import { request } from "../lib/session";
import { commands, matchKey } from "../lib/shortcuts";
import { useReader } from "../lib/view";
import { useAction } from "./common";
import { MarkedText } from "./notebook";
import { KeyHint } from "./ui/shortcut";

const modes = ["original", "bilingual", "translated"] as const;
type Mode = (typeof modes)[number];

function preparedTranslation(article: Article, assigned?: AIProfile) {
  const { rss } = article;
  return rss?.status === "ready" &&
    (!assigned ||
      (assigned.provider === rss.provider && assigned.model === rss.model))
    ? rss
    : undefined;
}
function useDestination(settings: Settings, article: Article) {
  const preferred = usePreferred("translation");
  const assigned = profileFor(settings, "translation");
  const prepared = preparedTranslation(article, assigned);
  const providers = [
    ...new Set([
      ...(prepared ? [prepared.provider] : []),
      ...settings.providers,
    ]),
  ];
  const [choice, setChoice] = useState("");
  const provider = providers.includes(choice)
    ? choice
    : (prepared?.provider ?? preferred);
  const model = assigned?.provider === provider ? assigned.model : "";
  const source = JSON.stringify([
    article.id,
    article.revision,
    provider,
    model,
  ]);
  return { provider, providers, prepared, setChoice, source };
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
export function useTranslation(article: Article) {
  const { library, notify, place } = useReader();
  const { provider, providers, prepared, setChoice, source } = useDestination(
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

  function load(start: number, only: boolean) {
    if (!provider) {
      notify("翻訳にはサーバーで AI 接続先を設定してください。");
      return;
    }
    void run(async () => {
      const result = await request<Translation>("translate", {
        articleId: article.id,
        revision: article.revision,
        provider,
        start,
        single: only,
      });
      if (
        result.paragraphs.every(
          (line, i) => line === article.paragraphs[result.start + i]
        )
      ) {
        notify("訳文は原文と同じです");
      }
      const combined = { ...manual };
      for (const [i, text] of result.paragraphs.entries()) {
        combined[result.start + i] = text;
      }
      update({ manual: combined, cursor: only ? cursor : result.next });
    });
  }
  function change(value: Mode) {
    if (value !== "original" && busy) {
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
  function toggle(index: number) {
    if (busy) {
      return;
    }
    if (!provider) {
      notify("翻訳にはサーバーで AI 接続先を設定してください。");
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
    prepared: Boolean(cached),
    single,
    lines,
    ...saved,
    change,
    toggle,
    provider,
    providers,
    changeProvider: setChoice,
    busy,
    error,
    next,
    more: () => load(next ?? 0, false),
  };
}
type Reading = ReturnType<typeof useTranslation>;

function Destination({ reading }: { reading: Reading }) {
  const { preview, library } = useReader();
  const { providers, busy, provider, changeProvider } = reading;
  if (preview) {
    return <p>デモ用の訳文です。本文は外部に送信されません。</p>;
  }
  if (!providers.length) {
    return <p>翻訳にはサーバーで AI 接続先を設定してください。</p>;
  }
  if (reading.prepared && providers.length === 1) {
    return <p>翻訳済み · {providerLabel(provider)}</p>;
  }
  if (provider && providers.length === 1) {
    return (
      <p>
        翻訳時に本文を{" "}
        {providerTitle(library.settings, "translation", provider)}{" "}
        に送信します。
      </p>
    );
  }
  return (
    <label>
      翻訳時の送信先
      <select
        disabled={busy}
        value={provider}
        onChange={(event) => changeProvider(event.target.value)}
      >
        {!provider && (
          <option disabled value="">
            接続先を選択
          </option>
        )}
        {providers.map((value) => (
          <option key={value} value={value}>
            {providerTitle(library.settings, "translation", value)}
          </option>
        ))}
      </select>
    </label>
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
                disabled={name !== "original" && (!provider || busy)}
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
              disabled={busy || !provider}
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
  const { mode, busy, error, next } = reading;
  return (
    <>
      {busy && <output className="translation-status">日本語に翻訳中…</output>}
      {!busy && error && (
        <div className="translation-status danger" role="alert">
          {error}
        </div>
      )}
      {!busy && mode !== "original" && next !== undefined && next > 0 && (
        <button
          type="button"
          className="link-action"
          onClick={() => reading.more()}
        >
          {next + 1} 段落目から続きを翻訳
        </button>
      )}
    </>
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

export function Paragraph({
  article,
  text,
  index,
  cited,
  reading,
}: {
  article: Article;
  text: string;
  index: number;
  cited: boolean;
  reading?: Reading;
}) {
  const line = reading?.lines[index];
  const translated = reading?.mode === "translated" && line;
  const both = showBoth(index, reading);
  return (
    <div className="passage" data-index={index}>
      <p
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
      </p>
      {both &&
        line &&
        (line !== text || hasTranslationMark(article, index, line)) && (
          <p lang="ja" className="translation" data-translated="true">
            <MarkedText
              article={article}
              index={index}
              text={line}
              translated
            />
          </p>
        )}
    </div>
  );
}
