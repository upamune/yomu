import { ArrowUp, BookPlus, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";

import { dateLabel } from "../lib/library";
import type { Message } from "../lib/library";
import { generalProviders, usePreferred, providerLabel } from "../lib/provider";
import { request, sync } from "../lib/session";
import { useReader, viewTitle } from "../lib/view";
import type { Panel, Reader } from "../lib/view";
import { Blank, Sheet, useAction } from "./common";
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
    choices.push({ name: article.title, body });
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
export function Answer({ row }: { row: Message }) {
  const { open, notify } = useReader();
  if (row.pending) {
    return <output className="hint">回答を作成中…</output>;
  }
  return (
    <section className="message answer">
      <Markdown
        allowedElements={[
          "p",
          "strong",
          "code",
          "pre",
          "ul",
          "ol",
          "li",
          "em",
          "br",
          "h2",
          "h3",
          "h4",
          "blockquote",
        ]}
        unwrapDisallowed
      >
        {row.text}
      </Markdown>
      <div className="answer-tools">
        {row.citations.length > 0 && (
          <>
            <details>
              <summary>出典 {row.citations.length} 件</summary>
              <Citations items={row.citations} />
            </details>
            <button
              type="button"
              aria-label="Wiki に保存"
              title="Wiki に保存"
              onClick={() =>
                open({ kind: "wiki", text: row.text, citations: row.citations })
              }
            >
              <BookPlus />
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="回答をコピー"
          title="回答をコピー"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(row.text);
              notify("回答をコピーしました");
            } catch {
              notify("コピーできませんでした");
            }
          }}
        >
          <Copy />
        </button>
      </div>
    </section>
  );
}
function Transcript({
  messages,
  sending,
}: {
  messages: Message[];
  sending?: string;
}) {
  const last = messages.at(-1)?.id;
  const transcript = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = transcript.current;
    if (list && (last || sending)) {
      const questions = list.querySelectorAll<HTMLElement>(".question");
      const start = questions.item(questions.length - 1);
      if (start) {
        list.scrollTop = start.offsetTop;
      }
    }
  }, [last, sending]);
  return (
    <div className="chat-thread" role="log" ref={transcript}>
      {messages.map((row) =>
        row.role === "user" ? (
          <section key={row.id} className="message question">
            {row.text}
          </section>
        ) : (
          <Answer key={row.id} row={row} />
        )
      )}
      {sending && (
        <>
          <section className="message question">{sending}</section>
          <output className="hint">回答を作成中…</output>
        </>
      )}
    </div>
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
  const provider = usePreferred(usage);
  const waiting = Boolean(messages.at(-1)?.pending);
  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void sync();
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [waiting]);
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
    waiting,
    busy,
    notice,
    messages,
    provider,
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
  const { provider, providers, busy, scope, setScope, choices, source } = chat;
  const { preview, open } = useReader();
  return (
    <div className="chat-source">
      {!providers.includes(provider) && (
        <p className="hint">AI の設定でプロファイルを確認してください。</p>
      )}
      <select
        aria-label="質問の対象"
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
    </div>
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
  const invalid = invalidQuestion(chat) || chat.waiting || busy;
  return (
    <Sheet title={panel.article ? "記事に質問" : "AI に質問"} side>
      <form
        className="chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!invalid) {
            void chat.send();
          }
        }}
      >
        <ContextChooser chat={chat} />
        {chat.switched && <Transfer {...chat} />}
        <Transcript
          messages={chat.messages}
          sending={busy ? question : undefined}
        />
        {!question && !busy && !chat.messages.length && (
          <div className="chat-prompts">
            {["要点を教えて", "具体例で説明して", "背景を知りたい"].map(
              (text) => (
                <button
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
        <div className="chat-input">
          <textarea
            ref={input}
            aria-label="質問"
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
            rows={1}
            maxLength={6000}
            placeholder="質問する"
            value={busy ? "" : question}
            disabled={busy}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <button
            type="submit"
            aria-label="送信"
            disabled={invalid}
            title="送信 (⌘ / Ctrl + Enter)"
          >
            <ArrowUp />
          </button>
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
