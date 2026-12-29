import { BookOpen, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { dateLabel } from "../lib/library";
import type { Message } from "../lib/library";
import {
  generalProviders,
  usePreferred,
  providerLabel,
  providerTitle,
} from "../lib/provider";
import { request, sync } from "../lib/session";
import { useReader, viewTitle } from "../lib/view";
import type { Panel, Reader } from "../lib/view";
import { Blank, Sheet, useAction } from "./common";
import { Action } from "./ui/controls";
import { Citations } from "./wiki";

export function Threads() {
  const { open, library } = useReader();
  const threads = new Map<string, Message>();
  for (const row of library.messages.toSorted((a, b) => a.at - b.at)) {
    threads.set(row.thread, row);
  }
  return (
    <Sheet title="会話履歴">
      {threads.size === 0 && <Blank title="まだ会話はありません" />}
      {[...threads.values()].toReversed().map((row) => (
        <button
          type="button"
          className="row stacked"
          key={row.thread}
          onClick={() => open({ kind: "chat", thread: row.thread })}
        >
          <small>
            {providerLabel(row.provider)} · {dateLabel(row.at)}
          </small>
          <span className="summary">{row.text}</span>
        </button>
      ))}
    </Sheet>
  );
}
type ChatPanel = Extract<Panel, { kind: "chat" }>;
interface SourceOption {
  name: string;
  body: {
    articleIds: string[];
    selection?: string;
    paragraph?: number;
    revision?: number;
    pageId?: string;
    issueId?: string;
  };
}
function passageName(index?: number) {
  return index === undefined ? "選択した範囲" : `段落 ${index + 1} の原文`;
}
function documents(
  { article, selection, page, thread, paragraph }: ChatPanel,
  messages: Message[],
  { library, results, place }: Reader
) {
  const choices: SourceOption[] = [];
  if (thread) {
    addPrior(choices, messages, library);
  }
  if (article) {
    const body = { articleIds: [article.id], revision: article.revision };
    if (selection) {
      choices.push({
        name: passageName(paragraph),
        body: { ...body, selection, paragraph },
      });
    }
    choices.push({ name: `${article.title}（第${article.revision}版）`, body });
  }
  if (page) {
    choices.push({
      name: page.title,
      body: { pageId: page.id, articleIds: [] },
    });
  }
  if (place.view === "issue") {
    choices.push({
      name: "この号",
      body: { articleIds: [], issueId: place.filter },
    });
  }
  if (results.length && !thread) {
    const articleIds = results.slice(0, 50).map((a) => a.id);
    choices.push({
      name: `一覧 · ${viewTitle(library, place)}（先頭 ${articleIds.length} 件）`,
      body: { articleIds },
    });
  }
  return choices;
}
function Transfer({
  messages,
  history,
  setHistory,
}: {
  messages: Message[];
  history: string[];
  setHistory: (ids: string[]) => void;
}) {
  return (
    <fieldset>
      <legend>引き継ぐ会話</legend>
      <small>
        選んだ発言だけを新しい接続先に送ります。選ばない場合は新規の会話になります。
      </small>
      {messages.slice(-8).map((message) => (
        <label className="check" key={message.id}>
          <input
            type="checkbox"
            checked={history.includes(message.id)}
            onChange={(event) =>
              setHistory(
                event.target.checked
                  ? [...history, message.id]
                  : history.filter((id) => id !== message.id)
              )
            }
          />
          <span className="summary">{message.text}</span>
        </label>
      ))}
    </fieldset>
  );
}
function Transcript({ messages }: { messages: Message[] }) {
  const { open } = useReader();
  const end = useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.id;
  useEffect(() => {
    if (last) {
      end.current?.scrollIntoView({ block: "nearest" });
    }
  }, [last]);
  return (
    <>
      {messages.map((row) => (
        <section
          className={`message ${row.role === "user" ? "question" : "answer"}`}
          key={row.id}
        >
          <small>
            {row.role === "user"
              ? "自分"
              : [providerLabel(row.provider), row.model]
                  .filter(Boolean)
                  .join(" · ")}
          </small>
          <p>{row.text}</p>
          {row.citations.length > 0 && (
            <details>
              <summary>出典（{row.citations.length}）</summary>
              <Citations items={row.citations} />
            </details>
          )}
          {row.role !== "user" && !row.pending && row.citations.length > 0 && (
            <button
              type="button"
              className="link-action"
              onClick={() =>
                open({ kind: "wiki", text: row.text, citations: row.citations })
              }
            >
              <BookOpen />
              Wiki に保存
            </button>
          )}
        </section>
      ))}
      <div ref={end} />
    </>
  );
}
function useChat(panel: ChatPanel) {
  const reader = useReader();
  const { busy, notice, run } = useAction();
  const providers = generalProviders(reader.library.settings);
  const [thread, setThread] = useState(panel.thread);
  const messages = reader.library.messages
    .filter((row) => row.thread === thread)
    .toSorted((a, b) => a.at - b.at);
  const previous = messages.at(-1)?.provider;
  const usage = panel.article ? ("article" as const) : ("library" as const);
  const preferred = usePreferred(usage);
  const [provider, setProvider] = useState(previous ?? preferred);
  const [scope, setScope] = useState(0);
  const [question, setQuestion] = useState(panel.question ?? "");
  const [history, setHistory] = useState<string[]>([]);
  const switched = Boolean(previous && previous !== provider);
  const choices = documents(panel, messages, reader);
  const source = choices[scope]?.body;
  const send = () =>
    run(async () => {
      if (!source) {
        return;
      }
      const answer = await request<Message>("chat", {
        provider,
        usage,
        question: question.trim(),
        thread: switched && !history.length ? undefined : thread,
        history: switched ? history : undefined,
        ...source,
      });
      setQuestion("");
      setThread(answer.thread);
      setHistory([]);
      await sync();
    });
  return {
    providers,
    usage,
    busy,
    notice,
    messages,
    provider,
    setProvider,
    scope,
    setScope,
    question,
    setQuestion,
    history,
    setHistory,
    switched,
    choices,
    source,
    send,
  };
}
function ContextChooser({ chat }: { chat: ReturnType<typeof useChat> }) {
  const {
    provider,
    providers,
    busy,
    setProvider,
    setHistory,
    scope,
    setScope,
    choices,
    source,
  } = chat;
  const { preview, open, library } = useReader();
  return (
    <>
      {preview ? (
        <p className="hint">
          デモでは回答例を表示します。質問や本文は外部に送信されません。
        </p>
      ) : (
        <label>
          送信先
          <select
            value={provider}
            disabled={busy}
            onChange={(event) => {
              setProvider(event.target.value);
              setHistory([]);
            }}
          >
            {providers.map((value) => (
              <option key={value} value={value}>
                {providerTitle(library.settings, chat.usage, value)}
              </option>
            ))}
            {!providers.includes(provider) && (
              <option disabled value={provider}>
                {providerLabel(provider) || "未設定"}
              </option>
            )}
          </select>
        </label>
      )}
      {!providers.length && (
        <p className="hint">
          AI 接続先がありません。サーバーで利用する接続先を有効にしてください。
        </p>
      )}
      <label>
        送信する資料
        <select
          value={scope}
          disabled={busy}
          onChange={(event) => {
            if (event.target.value === "library") {
              open({ kind: "research" });
            } else {
              setScope(Number(event.target.value));
            }
          }}
        >
          {!preview && <option value="library">ライブラリ全体から探す</option>}
          {choices.map((item, index) => (
            <option key={item.name} value={index}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {!source && (
        <p>
          出典がありません。記事または Wiki から新規の質問を開始してください。
        </p>
      )}
      {source?.selection && (
        <blockquote>
          {source.selection}
          {source.selection.length > 8000 && (
            <p className="danger">8,000 文字以内の範囲を選択してください。</p>
          )}
        </blockquote>
      )}
    </>
  );
}
function invalidQuestion({
  source,
  question,
  providers,
  provider,
}: ReturnType<typeof useChat>) {
  return (
    !source ||
    !providers.includes(provider) ||
    !question.trim() ||
    (source.selection?.length ?? 0) > 8000
  );
}
export function Chat({ panel }: { panel: ChatPanel }) {
  const chat = useChat(panel);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const { busy, question, setQuestion } = chat;
  const invalid = invalidQuestion(chat);
  return (
    <Sheet title="質問する" side>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void chat.send();
        }}
      >
        <ContextChooser chat={chat} />
        {chat.switched && <Transfer {...chat} />}
        <Transcript messages={chat.messages} />
        <label>
          質問
          <textarea
            ref={input}
            onKeyDown={(event) => {
              if (
                !event.nativeEvent.isComposing &&
                event.key === "Enter" &&
                (event.ctrlKey || event.metaKey)
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            rows={3}
            maxLength={6000}
            placeholder="気になったことを質問…"
            value={question}
            disabled={busy}
            onChange={(event) => setQuestion(event.target.value)}
          />
        </label>
        {!question && !busy && (
          <div className="inline">
            {["要点を教えて", "具体例で説明して", "背景を知りたい"].map(
              (text) => (
                <button
                  className="link-action"
                  type="button"
                  key={text}
                  onClick={() => {
                    setQuestion(text);
                    input.current?.focus();
                  }}
                >
                  {text}
                </button>
              )
            )}
          </div>
        )}
        {chat.notice}
        <div className="actions">
          <Action type="submit" primary disabled={busy || invalid}>
            {busy ? "回答を待っています…" : "送信"} <Send />{" "}
            <span aria-hidden="true" className="key-hint">
              <kbd>
                {/Mac|iPhone|iPad/u.test(navigator.platform) ? "⌘" : "Ctrl"}
              </kbd>
              <kbd>↵</kbd>
            </span>
          </Action>
        </div>
      </form>
    </Sheet>
  );
}

function addPrior(
  choices: SourceOption[],
  messages: Message[],
  library: Reader["library"]
) {
  const last = messages.findLast((row) => row.citations.length)?.citations[0];
  if (last) {
    const title =
      library.articles.find((row) => row.id === last.articleId)?.title ??
      "記事";
    choices.push({
      name: `直近の出典 · ${title}`,
      body: { articleIds: [last.articleId], revision: last.revision },
    });
  }
}
