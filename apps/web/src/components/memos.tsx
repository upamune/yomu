import {
  ArrowUpRight,
  Highlighter,
  NotebookPen,
  Search,
  Sparkles,
} from "lucide-react";
import { useRef, useState } from "react";

import type { Article, Highlight } from "../lib/library";
import { op } from "../lib/library";
import { withoutPanel } from "../lib/place";
import { persistEdits } from "../lib/session";
import { useReader } from "../lib/view";
import { Sheet } from "./common";
import { Action, IconButton } from "./ui/controls";

type Memo = NonNullable<Article["memos"]>[number];
type Entry =
  | { type: "メモ"; item: Memo }
  | { type: "ハイライト"; item: Highlight };
const filters = [
  { label: "すべて", tab: undefined },
  { label: "メモ", tab: "memos" },
  { label: "ハイライト", tab: "highlights" },
] as const;
type Filter = (typeof filters)[number]["label"];

function timeline(article: Article, filter: Filter, query: string) {
  const needle = query.trim().normalize("NFKC").toLowerCase();
  const match = (s: string) =>
    s.normalize("NFKC").toLowerCase().includes(needle);
  const entries: Entry[] = [];
  if (filter !== "ハイライト") {
    for (const item of article.memos ?? []) {
      entries.push({ type: "メモ", item });
    }
  }
  if (filter !== "メモ") {
    for (const item of article.highlights ?? []) {
      entries.push({ type: "ハイライト", item });
    }
  }
  return entries
    .filter((entry) =>
      entry.type === "メモ"
        ? match(entry.item.text)
        : match(`${entry.item.quote} ${entry.item.note}`)
    )
    .toSorted((a, b) => (b.item.createdAt ?? 0) - (a.item.createdAt ?? 0));
}
function label(entry: Entry) {
  if (entry.type === "ハイライト") {
    return entry.type;
  }
  if (entry.item.kind === "saved") {
    return "保存時";
  }
  return entry.item.kind === "ai" ? "AI" : "メモ";
}
function Row({ entry, article }: { entry: Entry; article: Article }) {
  const { navigate, place, open } = useReader();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [value, setValue] = useState("");
  const mark = entry.type === "ハイライト" ? entry.item : undefined;
  const { id } = entry.item;
  const text = entry.type === "メモ" ? entry.item.text : entry.item.note;
  const edit = () => {
    if (mark) {
      open({ kind: "annotation", article, mark });
      return;
    }
    setValue(text);
    setEditing(true);
  };
  const save = async () => {
    if (
      entry.type === "メモ" &&
      value.trim() &&
      (await persistEdits(
        op(article, {
          field: "memo",
          value: { ...entry.item, text: value.trim() },
        })
      ))
    ) {
      setEditing(false);
    }
  };
  return (
    <section className="memo-row">
      <header>
        <span>{label(entry)}</span>
        {entry.item.createdAt && (
          <time>
            {new Date(entry.item.createdAt).toLocaleString("ja-JP", {
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        )}
        <span className="grow" />
        {!editing && !confirm && (
          <>
            <button type="button" onClick={edit}>
              編集
            </button>
            <button type="button" onClick={() => setConfirm(true)}>
              削除
            </button>
          </>
        )}
      </header>
      {mark && (
        <button
          type="button"
          className="memo-quote"
          onClick={() =>
            navigate({
              ...withoutPanel(place),
              translation: undefined,
              item: article.id,
              revision: String(mark.revision),
              p: String(mark.paragraph),
              mark: mark.translation ? mark.id : undefined,
            })
          }
        >
          <span dir="auto">{mark.quote}</span>
          <ArrowUpRight size={15} />
        </button>
      )}
      {editing ? (
        <>
          <textarea
            aria-label="メモを編集"
            rows={3}
            maxLength={4000}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <div className="actions">
            <Action onClick={() => setEditing(false)}>キャンセル</Action>
            <Action primary disabled={!value.trim()} onClick={save}>
              保存
            </Action>
          </div>
        </>
      ) : (
        text && <p dir="auto">{text}</p>
      )}
      {confirm && (
        <div className="actions">
          <Action onClick={() => setConfirm(false)}>キャンセル</Action>
          <Action
            onClick={() =>
              persistEdits(
                op(
                  article,
                  mark
                    ? { field: "annotation", value: id }
                    : { field: "memo", value: id }
                )
              )
            }
          >
            削除する
          </Action>
        </div>
      )}
    </section>
  );
}
function Timeline({ article }: { article: Article }) {
  const { tools, memoDrafts, panel, open } = useReader();
  const [draft, setDraft] = useState(() => memoDrafts?.get(article.id) ?? "");
  const tab = panel?.kind === "memos" ? panel.filter : undefined;
  const filter = filters.find((f) => f.tab === tab)?.label ?? "すべて";
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const update = (text: string) => {
    setDraft(text);
    if (text) {
      memoDrafts?.set(article.id, text);
    } else {
      memoDrafts?.delete(article.id);
    }
  };
  const hint =
    filter === "ハイライト"
      ? "本文を選択してハイライトできます"
      : "この記事にメモを残せます";
  const rows = timeline(article, filter, query);
  const save = async () => {
    if (!draft.trim() || busy) {
      return;
    }
    setBusy(true);
    const ok = await persistEdits(
      op(article, {
        field: "memo",
        value: {
          id: crypto.randomUUID(),
          text: draft.trim(),
          kind: "note",
          createdAt: Date.now(),
        },
      })
    );
    setBusy(false);
    if (ok) {
      update("");
      setQuery("");
      setSearch(false);
      if (filter === "ハイライト") {
        open({ kind: "memos" });
      }
      scroll.current?.scrollTo(0, 0);
    }
  };
  return (
    <div className="memo-panel">
      <div className="memo-filter">
        {filters.map(({ label: f, tab: value }) => (
          <button
            type="button"
            key={f}
            aria-pressed={filter === f}
            onClick={() => {
              open({ kind: "memos", filter: value });
              scroll.current?.scrollTo(0, 0);
            }}
          >
            {f}
          </button>
        ))}
        <span className="grow" />
        <IconButton
          label="メモを検索"
          aria-pressed={search}
          onClick={() => {
            setQuery("");
            setSearch(!search);
          }}
        >
          <Search />
        </IconButton>
        <IconButton
          label="この記事に質問"
          onClick={() => tools?.current?.ask()}
        >
          <Sparkles />
        </IconButton>
      </div>
      {search && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="メモや引用を検索"
          aria-label="メモや引用を検索"
        />
      )}
      <div ref={scroll} className="memo-stream">
        {rows.map((entry) => (
          <Row
            key={entry.type + entry.item.id}
            article={article}
            entry={entry}
          />
        ))}
        {rows.length === 0 && (
          <p className="hint">{query ? "一致するメモはありません" : hint}</p>
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <textarea
          value={draft}
          onChange={(e) => update(e.target.value)}
          onKeyDown={(e) => {
            if (
              !e.nativeEvent.isComposing &&
              (e.ctrlKey || e.metaKey) &&
              e.key === "Enter"
            ) {
              e.preventDefault();
              void save();
            }
          }}
          disabled={busy}
          placeholder="この記事にメモ…"
          aria-label="メモを書く"
          maxLength={4000}
          rows={2}
        />
        <div className="actions">
          <button
            type="button"
            disabled={!article.paragraphs.length}
            onClick={() => tools?.current?.annotate()}
          >
            <Highlighter size={16} />
            引用を追加
          </button>
          <span className="grow" />
          <Action type="submit" primary disabled={!draft.trim() || busy}>
            <NotebookPen size={16} />
            追加
          </Action>
        </div>
      </form>
    </div>
  );
}
export function Memos() {
  const { active, articlesById } = useReader();
  const article = active && articlesById.get(active.id);
  return (
    <Sheet title="メモ" side>
      {article ? (
        <Timeline key={article.id} article={article} />
      ) : (
        <p>記事を選択してください</p>
      )}
    </Sheet>
  );
}
