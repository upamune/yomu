import { useState } from "react";

import type {
  Article,
  Highlight,
  Citation,
  Message,
  SyntaxSpan,
} from "../lib/library";
import { op } from "../lib/library";
import { generalProviders, usePreferred, providerTitle } from "../lib/provider";
import { persistEdits, request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { Sheet, useAction, Blank } from "./common";
import { Action } from "./ui/controls";
import { Citations } from "./wiki";

interface Entry {
  article: Article;
  mark: Highlight;
}
// A reader's annotation may start in the middle of a token. Keep each
// annotation a single button, and clip the colours at its edges.
function syntaxText(
  text: string,
  spans: SyntaxSpan[] | undefined,
  start: number,
  end: number
) {
  if (!spans) {
    return text.slice(start, end);
  }
  const nodes = [];
  let at = start;
  for (const [left, right, tone] of spans) {
    if (left >= end) {
      break;
    }
    const from = Math.max(left, at);
    const to = Math.min(right, end);
    if (to <= from) {
      continue;
    }
    nodes.push(
      text.slice(at, from),
      <span key={from} data-syntax={tone}>
        {text.slice(from, to)}
      </span>
    );
    at = to;
  }
  nodes.push(text.slice(at, end));
  return nodes;
}

export function MarkedText({
  article,
  index,
  text,
  translated = false,
  spans,
}: {
  article: Article;
  index: number;
  text: string;
  translated?: boolean;
  spans?: SyntaxSpan[];
}) {
  const { open } = useReader();
  const marks =
    article.highlights?.filter(
      (m) =>
        m.revision === article.revision &&
        m.paragraph === index &&
        m.translation === (translated ? text : undefined) &&
        text.startsWith(m.quote, m.start)
    ) ?? [];
  if (!marks.length) {
    return syntaxText(text, spans, 0, text.length);
  }
  const ends = new Set([0, text.length]);
  for (const m of marks) {
    ends.add(m.start);
    ends.add(m.start + m.quote.length);
  }
  const cuts = [...ends].toSorted((a, b) => a - b);
  return (
    <>
      {cuts.slice(1).map((end, i) => {
        const start = cuts[i];
        const piece = syntaxText(text, spans, start, end);
        const mark = marks.find(
          (m) => m.start <= start && m.start + m.quote.length >= end
        );
        return mark ? (
          <mark key={start}>
            <button
              type="button"
              title={mark.note || "ハイライトを編集"}
              onClick={() => open({ kind: "annotation", article, mark })}
            >
              {piece}
            </button>
          </mark>
        ) : (
          piece
        );
      })}
    </>
  );
}
function tagsFrom(value: string) {
  return [
    ...new Set(
      value
        .split(/[,、\s]+/u)
        .map((s) => s.replace(/^#/u, ""))
        .filter(Boolean)
    ),
  ];
}
export function Annotation({ article, mark }: Entry) {
  const { open, notify } = useReader();
  const exists = article.highlights?.some((h) => h.id === mark.id);
  const [note, setNote] = useState(mark.note);
  const [tags, setTags] = useState(mark.tags.join(" "));
  const [quote, setQuote] = useState(mark.quote);
  const { run, notice, busy } = useAction();
  const save = (remove: boolean) =>
    run(async () => {
      const value = remove
        ? mark.id
        : editedMark({ article, mark }, quote, note, tags);
      if (await persistEdits(op(article, { field: "annotation", value }))) {
        open();
        notify(
          remove ? "ハイライトを削除しました" : "ハイライトを保存しました"
        );
      }
    });
  return (
    <Sheet title={exists ? "ハイライトを編集" : "ハイライトを追加"}>
      <div className="later-form notebook">
        <small>
          {article.title} · 段落 {mark.paragraph + 1}
          {mark.translation && " · 訳文"}
        </small>
        {exists ? (
          <blockquote>{quote}</blockquote>
        ) : (
          <label>
            {mark.translation ? "引用する訳文" : "引用する原文"}
            <textarea
              value={quote}
              rows={4}
              onChange={(e) => setQuote(e.target.value)}
            />
          </label>
        )}
        <label>
          注釈
          <textarea
            maxLength={4000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
          />
        </label>
        <label>
          タグ
          <input
            value={tags}
            placeholder="スペースで区切る"
            onChange={(e) => setTags(e.target.value)}
          />
        </label>
        {notice}
        <Action primary disabled={busy} onClick={() => save(false)}>
          ハイライトを保存
        </Action>
        {exists && (
          <Action disabled={busy} onClick={() => save(true)}>
            ハイライトを削除
          </Action>
        )}
      </div>
    </Sheet>
  );
}
function EntryRow({ article, mark }: Entry) {
  const { navigate, open } = useReader();
  return (
    <section className="notebook-entry">
      <small>
        {article.source} · {article.title}
        {mark.translation && " · 訳文"}
      </small>
      <button
        type="button"
        className="quote"
        onClick={() =>
          navigate({
            view: "all",
            item: article.id,
            revision: String(mark.revision),
            p: String(mark.paragraph),
            mark: mark.translation ? mark.id : undefined,
          })
        }
      >
        {mark.quote}
      </button>
      {mark.note && <p>{mark.note}</p>}
      <div>
        {[...new Set([...article.tags, ...mark.tags])]
          .map((t) => `#${t}`)
          .join(" ")}
      </div>
      <Action onClick={() => open({ kind: "annotation", article, mark })}>
        注釈とタグを編集
      </Action>
    </section>
  );
}
export function Notes() {
  const { library } = useReader();
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const entries = library.articles.flatMap(
    (article) => article.highlights?.map((mark) => ({ article, mark })) ?? []
  );
  const names = new Set(
    entries.flatMap((e) => [...e.article.tags, ...e.mark.tags])
  );
  const results = entries.filter(({ article, mark }) => {
    const tags = [...article.tags, ...mark.tags];
    return (
      (!tag || tags.includes(tag)) &&
      [article.title, article.source, mark.quote, mark.note, ...tags]
        .join(" ")
        .normalize("NFKC")
        .toLowerCase()
        .includes(q.normalize("NFKC").trim().toLowerCase())
    );
  });
  return (
    <Sheet title="ハイライト">
      <div className="later-form notebook">
        <input
          aria-label="ハイライトを検索"
          placeholder="引用、注釈、記事名、タグで検索"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          aria-label="タグで絞り込む"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        >
          <option value="">すべてのタグ</option>
          {[...names].toSorted().map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {results.map((entry) => (
          <EntryRow key={entry.article.id + entry.mark.id} {...entry} />
        ))}
        {!results.length && (
          <Blank
            title={
              entries.length
                ? "該当するハイライトはありません"
                : "本文を選択して H でハイライトを追加できます"
            }
          />
        )}
      </div>
    </Sheet>
  );
}
export function Research() {
  const [question, setQuestion] = useState("");
  const [refs, setRefs] = useState<Citation[]>();
  const [answer, setAnswer] = useState<Message>();
  const [provider, setProvider] = useState(usePreferred("library"));
  const [selected, setSelected] = useState<string[]>([]);
  const { run, notice, busy } = useAction();
  const find = () =>
    run(async () => {
      const { citations } = await request<{ citations: Citation[] }>(
        "evidence",
        { question }
      );
      setRefs(citations);
      setSelected(citations.map((c) => c.articleId));
    });
  const send = () =>
    run(async () => {
      const evidence = refs?.filter((c) => selected.includes(c.articleId));
      setAnswer(
        await request<Message>("chat", { question, provider, evidence })
      );
      await sync();
    });
  return (
    <Sheet title="ライブラリに質問">
      <div className="later-form notebook">
        <label>
          質問
          <textarea
            disabled={busy}
            rows={2}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              setAnswer(undefined);
              setRefs(undefined);
            }}
            placeholder="冬のフェリーの始発は何時？"
          />
        </label>
        {notice}
        {!refs && (
          <Action primary disabled={busy || !question.trim()} onClick={find}>
            送信前に資料を探す
          </Action>
        )}
        {refs?.length === 0 && (
          <Blank title="本文に見つかりません。キーワードを変えてください" />
        )}
        {refs && refs.length > 0 && !answer && (
          <ReviewEvidence
            {...{
              provider,
              setProvider,
              busy,
              refs,
              selected,
              setSelected,
              send,
            }}
          />
        )}
        {answer && (
          <>
            <p>{answer.text}</p>
            <Citations items={answer.citations} />
          </>
        )}
      </div>
    </Sheet>
  );
}
function selectionStart(article: Article, mark: Highlight, quote: string) {
  const text = mark.translation ?? article.paragraphs[mark.paragraph] ?? "";
  if ((mark.translation?.length ?? 0) > 65_536) {
    throw new Error("訳文の段落が長すぎます");
  }
  const start = quote === mark.quote ? mark.start : text.indexOf(quote);
  if (!quote.trim() || start < 0 || quote.length > 8000) {
    throw new Error("同じ段落から8,000文字以内で選んでください");
  }
  return start;
}
function editedMark(
  { article, mark }: Entry,
  quote: string,
  note: string,
  tags: string
) {
  const start = selectionStart(article, mark, quote);
  const names = tagsFrom(tags);
  if (names.length > 24 || names.some((s) => s.length > 80)) {
    throw new Error("タグは各80文字、24個までです");
  }
  return { ...mark, quote, start, note, tags: names };
}
function ReviewEvidence({
  provider,
  setProvider,
  busy,
  refs,
  selected,
  setSelected,
  send,
}: {
  provider: string;
  setProvider: (value: string) => void;
  busy: boolean;
  refs: Citation[];
  selected: string[];
  setSelected: (value: string[]) => void;
  send: () => void;
}) {
  const { library, articlesById } = useReader();
  return (
    <>
      {" "}
      <small>質問とチェックした引用だけを送ります。</small>
      {refs.map((c) => (
        <label className="notebook-entry" key={c.articleId}>
          <input
            type="checkbox"
            disabled={busy}
            checked={selected.includes(c.articleId)}
            onChange={(e) =>
              setSelected(
                e.target.checked
                  ? [...selected, c.articleId]
                  : selected.filter((id) => id !== c.articleId)
              )
            }
          />
          {articlesById.get(c.articleId)?.title}
          <blockquote>{c.quote}</blockquote>
        </label>
      ))}
      <select
        aria-label="質問の送信先"
        value={provider}
        disabled={busy}
        onChange={(e) => setProvider(e.target.value)}
      >
        {!provider && (
          <option disabled value="">
            接続先を選択
          </option>
        )}
        {generalProviders(library.settings).map((id) => (
          <option key={id} value={id}>
            {providerTitle(library.settings, "library", id)}
          </option>
        ))}
      </select>
      <Action
        primary
        disabled={busy || !selected.length || !provider}
        onClick={send}
      >
        {provider ? "選んだ資料で質問" : "AI の接続先を設定してください"}
      </Action>
    </>
  );
}
