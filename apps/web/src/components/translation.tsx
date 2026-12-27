import { useState } from "react";

import type { Article, Translation } from "../lib/library";
import { request } from "../lib/session";
import { commands } from "../lib/shortcuts";
import { useReader } from "../lib/view";
import { useAction } from "./common";
import { KeyHint } from "./ui/shortcut";

const modes = ["original", "bilingual", "translated"] as const;
type Mode = (typeof modes)[number];

export function useTranslation(article: Article) {
  const { library, notify } = useReader();
  const { providers } = library.settings;
  const [choice, setChoice] = useState("");
  const provider = providers.includes(choice) ? choice : providers[0];
  const [mode, setMode] = useState<Mode>("original");
  const [lines, setLines] = useState<Record<number, string>>({});
  const [next, setNext] = useState<number | undefined>(0);
  const [single, setSingle] = useState<number>();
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
      setLines((prev) => {
        const combined = { ...prev };
        for (const [i, text] of result.paragraphs.entries()) {
          combined[result.start + i] = text;
        }
        return combined;
      });
      if (!only) {
        setNext(result.next);
      }
    });
  }
  function change(value: Mode) {
    if (!provider && value !== "original") {
      notify("翻訳にはサーバーで AI 接続先を設定してください。");
      return;
    }
    setMode(value);
    setSingle(undefined);
    if (value !== "original" && next === 0 && !busy) {
      load(0, false);
    }
  }
  function toggle(index: number) {
    if (!provider) {
      notify("翻訳にはサーバーで AI 接続先を設定してください。");
      return;
    }
    setMode("original");
    if (single === index && lines[index]) {
      setSingle(undefined);
      return;
    }
    setSingle(index);
    if (!lines[index] && !busy) {
      load(index, true);
    }
  }
  function changeProvider(value: string) {
    setChoice(value);
    setMode("original");
    setLines({});
    setNext(0);
    setSingle(undefined);
  }
  return {
    mode,
    single,
    lines,
    change,
    toggle,
    provider,
    providers,
    changeProvider,
    busy,
    error,
    next,
    more: () => load(next ?? 0, false),
  };
}
type Reading = ReturnType<typeof useTranslation>;

export function TranslationBar({
  reading,
  translate,
}: {
  reading: Reading;
  translate: () => void;
}) {
  const { mode, change, providers, provider, busy, error, next, single } =
    reading;
  return (
    <>
      <fieldset className="translation-bar" aria-label="本文の表示">
        {modes.map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={mode === name}
            onClick={() => change(name)}
          >
            {commands[name]}
            <KeyHint name={name} />
          </button>
        ))}
        <button
          type="button"
          onClick={translate}
          aria-pressed={single !== undefined}
        >
          段落訳
          <KeyHint name="translate" />
        </button>
        {providers.length > 0 && (
          <select
            disabled={busy}
            aria-label="翻訳の送信先"
            value={provider}
            onChange={(event) => reading.changeProvider(event.target.value)}
          >
            {providers.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        )}
      </fieldset>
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
function showBoth(index: number, reading?: Reading) {
  return reading?.mode === "bilingual" || reading?.single === index;
}
export function Paragraph({
  text,
  index,
  cited,
  reading,
}: {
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
        {translated || text}
      </p>
      {both && line && (
        <p lang="ja" className="translation">
          {line}
        </p>
      )}
    </div>
  );
}
