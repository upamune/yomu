import {
  Bookmark,
  CheckCheck,
  Highlighter,
  NotebookPen,
  Sparkles,
  Rss,
  Settings2,
  SlidersHorizontal,
  Star,
  VolumeX,
} from "lucide-react";
import { useState } from "react";

import { normalize, op, suggestions, title } from "../lib/library";
import type { Article, ArticleEdit } from "../lib/library";
import { enqueue, request, sync, persistEdits } from "../lib/session";
import { useReader, viewTitle } from "../lib/view";
import { Sheet, useAction } from "./common";
import { PersonalRss } from "./delivery";
import { RefreshArticle } from "./later";
import { Action } from "./ui/controls";
import { KeyHint } from "./ui/shortcut";

export function Search() {
  const { library, navigate, place, open } = useReader();
  const [query, setQuery] = useState(place.q ?? "");
  const term = query.trim();
  const normalized = normalize(term);
  const pages = term
    ? library.pages.filter((page) =>
        normalize(`${page.title} ${page.markdown}`).includes(normalized)
      )
    : [];
  const articles = term ? suggestions(library.articles, term) : [];
  return (
    <Sheet title="ライブラリを検索">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (term) {
            navigate({ view: "search", q: term });
          }
        }}
      >
        <input
          aria-label="検索語"
          type="search"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              open();
            }
          }}
          placeholder="記事の本文、タグ、Wiki…"
          value={query}
          maxLength={300}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="actions">
          <Action primary type="submit" disabled={!term}>
            検索結果を開く
          </Action>
        </div>
      </form>
      {pages.length > 0 && <h3>Wiki</h3>}
      {pages.map((page) => (
        <button
          type="button"
          className="row"
          key={page.id}
          onClick={() => navigate({ view: "wiki", item: page.id })}
        >
          {title(page.title)}
        </button>
      ))}
      {articles.length > 0 && <h3>記事</h3>}
      {articles.map((article) => (
        <button
          type="button"
          className="row stacked"
          key={article.id}
          onClick={() =>
            navigate({
              view: "search",
              q: term,
              item: article.id,
              revision: String(article.revision),
            })
          }
        >
          <small>{article.source}</small>
          {title(article.title)}
        </button>
      ))}
    </Sheet>
  );
}
export function Batch() {
  const { library, results, place, open, navigate, notify } = useReader();
  // Keep the initial upper bound even if a poll adds new articles while this panel is open.
  // oxlint-disable-next-line react/hook-use-state
  const [initial] = useState(() => results.filter((article) => !article.read));
  const { run, notice, busy } = useAction();
  const source = library.sources.find(
    (row) => place.view === "source" && row.id === place.filter
  );
  const { searches } = library.settings;
  const query = place.q;
  const saved = query && searches.includes(query);
  return (
    <Sheet title={viewTitle(library, place)}>
      {source && !source.single && (
        <button
          type="button"
          className="row"
          onClick={() => open({ kind: "source", source })}
        >
          購読元を管理 <Settings2 />
        </button>
      )}
      <button
        type="button"
        className="row"
        onClick={() => open({ kind: "add" })}
      >
        購読を追加
      </button>
      {query && (
        <>
          <button
            type="button"
            className="row"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const next = saved
                  ? searches.filter((value) => value !== query)
                  : [...searches, query];
                await request("settings", { searches: next }, "PUT");
                await sync();
                open();
              })
            }
          >
            {saved ? "保存した検索から削除" : "この検索を保存"} <Bookmark />
          </button>
          <PersonalRss query={query} />
        </>
      )}
      <button
        type="button"
        className="row"
        disabled={!initial.length}
        onClick={async () => {
          if (!confirm(`一覧の未読 ${initial.length} 件を既読にしますか？`)) {
            return;
          }
          await enqueue(
            initial.map((article) =>
              op(article, { field: "read", value: true })
            )
          );
          open();
          notify("既読にしました");
        }}
      >
        未読 {initial.length} 件を既読にする <CheckCheck />
      </button>
      <button
        type="button"
        className="row"
        onClick={() => navigate({ view: "stars" })}
      >
        スターだけを表示 <Star />
      </button>
      <button
        type="button"
        className="row"
        disabled={!results.length}
        onClick={() => open({ kind: "chat" })}
      >
        {place.view === "issue" ? "この号に質問" : "この一覧に質問"}{" "}
        <Sparkles />
      </button>
      {notice}
    </Sheet>
  );
}
function SaveMemo({ article }: { article: Article }) {
  const { open } = useReader();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(article.saveNote ?? "");
  const save = !article.saved && !article.reading?.archivedAt;
  const editLabel = article.saveNote ? "保存メモを編集" : "保存メモを追加";
  const commit = async () => {
    const edits = [];
    if (save) {
      edits.push(op(article, { field: "saved", value: true }));
    }
    if (note.trim() !== (article.saveNote ?? "")) {
      edits.push(op(article, { field: "saveNote", value: note.trim() }));
    }
    if (await persistEdits(edits)) {
      open();
    }
  };
  if (!editing) {
    return (
      <button type="button" className="row" onClick={() => setEditing(true)}>
        <NotebookPen />
        {save ? "メモを付けてあとで読む" : editLabel}
      </button>
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void commit();
      }}
    >
      <label>
        保存メモ
        <textarea
          rows={3}
          value={note}
          placeholder="どこで、何が気になった？"
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="actions">
        <Action type="button" onClick={() => setEditing(false)}>
          キャンセル
        </Action>
        <Action primary type="submit">
          保存
        </Action>
      </div>
    </form>
  );
}
function FeedAction({ article }: { article: Article }) {
  const { sourcesById, open } = useReader();
  const source = sourcesById.get(article.sourceId)?.source;
  return (
    <>
      {" "}
      {source?.single && !source.blocked && (
        <button
          type="button"
          className="row"
          onClick={() => open({ kind: "add", from: article })}
        >
          <Rss /> {article.episode ? "この番組を購読" : "このサイトを購読"}
        </button>
      )}
      {source && !source.single && (
        <button
          type="button"
          className="row"
          onClick={() => open({ kind: "source", source })}
        >
          購読元を管理 <Settings2 />
        </button>
      )}
    </>
  );
}
export function ArticleActions({ article }: { article: Article }) {
  const { library, open, navigate } = useReader();
  const [tags, setTags] = useState(article.tags.join(", "));
  const values = [
    ...new Set(
      tags
        .split(/[,、]/u)
        .map((value) => value.trim())
        .filter(Boolean)
    ),
  ];
  const valid =
    values.length <= 50 && values.every((value) => value.length <= 100);
  const latest =
    library.articles.find((row) => row.id === article.id)?.revision ??
    article.revision;
  return (
    <Sheet title="記事の操作">
      <FeedAction article={article} />
      <SaveMemo article={article} />
      {latest === article.revision && <RefreshArticle article={article} />}
      <button
        type="button"
        className="row"
        onClick={() => open({ kind: "taste", article })}
      >
        <SlidersHorizontal /> 関心を調整 <KeyHint name="taste" />
      </button>
      <button
        type="button"
        className="row"
        onClick={async () => {
          await enqueue(op(article, { field: "muted", value: !article.muted }));
          open();
        }}
      >
        {article.muted ? "ミュートを解除" : "この記事をミュート"} <VolumeX />
      </button>
      <button
        type="button"
        className="row"
        onClick={() => open({ kind: "settings" })}
      >
        文字サイズと表示
      </button>
      {latest > 1 && (
        <label>
          記事の版
          <select
            value={article.revision}
            onChange={(event) =>
              navigate({
                view: "all",
                item: article.id,
                revision: event.target.value,
              })
            }
          >
            {Array.from({ length: latest }, (_, i) => (
              <option value={latest - i} key={i}>
                第{latest - i}版
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        タグ（カンマ区切り）
        <input value={tags} onChange={(event) => setTags(event.target.value)} />
      </label>
      {!valid && (
        <p className="danger">タグは各 100 文字以内、最大 50 件です。</p>
      )}
      <div className="actions">
        <Action
          primary
          disabled={!valid}
          onClick={async () => {
            await enqueue(op(article, { field: "tags", value: values }));
            open();
          }}
        >
          タグを保存
        </Action>
      </div>
    </Sheet>
  );
}
const levels = new Map<Article["manual"], string>([
  ["inherit", "自動"],
  ["star", "スター"],
  ["highlight", "強調"],
  ["off", "なし"],
]);
export function Taste({ article }: { article: Article }) {
  const { open, notify } = useReader();
  const { run, notice, busy } = useAction();
  const change = async (edit: ArticleEdit) => {
    await enqueue(op(article, edit));
    open();
    notify("関心の設定を更新しました");
  };
  return (
    <Sheet title="関心を調整">
      <h3>{title(article.title)}</h3>
      <p>
        {article.score} 点 · {levels.get(article.level)}
      </p>
      <p className="hint">{article.reason || "評価履歴なし"}</p>
      <h3>スターと強調</h3>
      <div className="chips">
        {[...levels].map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={value === article.manual}
            onClick={() => change({ field: "manual", value })}
          >
            {value === "star" && <Star />}
            {value === "highlight" && <Highlighter />}
            {label}
          </button>
        ))}
      </div>
      <h3>似た記事の判定に反映</h3>
      <div className="chips">
        <Action
          primary
          onClick={() => change({ field: "feedback", value: "more" })}
        >
          読みたい
        </Action>
        <Action onClick={() => change({ field: "feedback", value: "less" })}>
          今は違う
        </Action>
        <Action onClick={() => change({ field: "feedback", value: "clear" })}>
          評価を取り消す
        </Action>
      </div>
      {notice}
      <button
        type="button"
        className="danger"
        disabled={busy}
        onClick={() =>
          run(async () => {
            if (!confirm("この記事への反応を学習履歴から削除しますか？")) {
              return;
            }
            await request("history/clear", { articleId: article.id });
            await sync();
            open();
          })
        }
      >
        この記事の学習履歴を削除
      </button>
    </Sheet>
  );
}
export function Conflicts() {
  const { articlesById, conflicts, open } = useReader();
  return (
    <Sheet title="同期時の競合">
      <p>ほかの端末で同じ項目が変更されました。残す内容を選んでください。</p>
      {conflicts.map((row) => {
        const article = articlesById.get(row.target);
        const server = article && Reflect.get(article, row.field);
        return (
          <div className="row stacked" key={row.id}>
            <strong>{article?.title ?? row.target}</strong>
            <small>
              {row.field} · サーバー {JSON.stringify(server) ?? "不明"} /
              この端末 {JSON.stringify(row.value)}
            </small>
            <div className="actions">
              <Action
                onClick={async () => {
                  await enqueue([], row.id);
                  if (conflicts.length === 1) {
                    open();
                  }
                }}
              >
                サーバーを優先
              </Action>
              {article && (
                <Action
                  primary
                  onClick={async () => {
                    await enqueue(op(article, row), row.id);
                    if (conflicts.length === 1) {
                      open();
                    }
                  }}
                >
                  この端末を優先
                </Action>
              )}
            </div>
          </div>
        );
      })}
    </Sheet>
  );
}
