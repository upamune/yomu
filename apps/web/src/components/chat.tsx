import {
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Copy,
  Globe,
  NotebookPen,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import Markdown from "react-markdown";

import { Select } from "@/components/ui/select";

import { dateLabel, op, safeUrl, title as articleTitle } from "../lib/library";
import type { Message } from "../lib/library";
import { generalProviders, usePreferred, providerLabel } from "../lib/provider";
import { enqueue, persistEdits, request, sync } from "../lib/session";
import { useReader, viewTitle } from "../lib/view";
import type { Panel, Reader } from "../lib/view";
import { Blank, ResultImage, Sheet, useAction } from "./common";
import { Citations } from "./proposals";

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
          onClick={() =>
            open({
              kind: "chat",
              thread: row.thread,
              agent: Boolean(row.agent),
            })
          }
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
    translated?: boolean;
    paragraph?: number;
    revision?: number;
    issueId?: string;
  };
}
function passageName(index?: number, translated?: boolean) {
  if (translated) {
    return "選択した訳文";
  }
  return index === undefined ? "選択した範囲" : `段落 ${index + 1} の原文`;
}
function documents(
  { article, selection, thread, paragraph, translated }: ChatPanel,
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
        name: passageName(paragraph, translated),
        body: { ...body, selection, paragraph, translated },
      });
    }
    choices.push({ name: article.title, body });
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
const agentStatus = {
  applied: "実行済み",
  declined: "取り消しました",
  failed: "実行できませんでした",
  review: "確認期限が過ぎました",
  running: "登録中",
  answer: "",
  request: "",
};

function ArticleResults({
  ids,
  details,
}: {
  ids: string[];
  details: string[];
}) {
  const { articlesById, navigate } = useReader();
  const [expanded, setExpanded] = useState(false);
  const { run, notice, busy } = useAction();
  return (
    <div className="article-results">
      {(expanded ? ids : ids.slice(0, 3)).map((id, i) => {
        const article = articlesById.get(id);
        if (!article) {
          return (
            <div key={id} className="result-row">
              <span>{details[i]} · この記事は利用できません</span>
            </div>
          );
        }
        const heading = articleTitle(article.title);
        const save = article.saved ? "保存を解除" : "あとで読む";
        return (
          <div key={id} className="result-row">
            <button
              type="button"
              className="result-open"
              onClick={() => navigate({ view: "all", item: article.id })}
            >
              <span>
                <strong>{heading}</strong>
                <small>
                  {article.source} · {dateLabel(article.published, true)}
                </small>
              </span>
              <ResultImage article={article} />
            </button>
            <button
              type="button"
              className="result-save"
              aria-label={`${heading}を${save}`}
              title={save}
              aria-pressed={article.saved}
              disabled={busy}
              onClick={() =>
                run(() =>
                  enqueue(
                    op(article, { field: "saved", value: !article.saved })
                  )
                )
              }
            >
              <Bookmark fill={article.saved ? "currentColor" : "none"} />
            </button>
          </div>
        );
      })}
      {ids.length > 3 && (
        <button
          type="button"
          className="result-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "折りたたむ" : `残り ${ids.length - 3} 件を表示`}
        </button>
      )}
      {notice}
    </div>
  );
}

function AgentReply({
  row,
  turn,
}: {
  row: Message;
  turn: NonNullable<Message["agent"]>;
}) {
  const { busy, run, notice } = useAction();
  const decide = (accept: boolean) =>
    run(async () => {
      await request("agent/decision", { id: row.id, accept });
      await sync();
    });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!turn.expires || turn.expires <= now) {
      return;
    }
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      turn.expires - now
    );
    return () => window.clearTimeout(timer);
  }, [now, turn.expires]);
  const review = turn.state === "review" && (turn.expires ?? 0) > now;
  return (
    <section className="message agent-response">
      <strong>{row.text}</strong>
      {turn.state === "answer" && turn.items?.length ? (
        <ArticleResults ids={turn.items} details={turn.details} />
      ) : (
        turn.details.map((line, index) => <div key={index}>{line}</div>)
      )}
      {review ? (
        <footer>
          <button type="button" disabled={busy} onClick={() => decide(false)}>
            取り消す
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => decide(true)}
          >
            実行する
          </button>
        </footer>
      ) : (
        <output className="hint">{agentStatus[turn.state]}</output>
      )}
      {notice}
    </section>
  );
}

type WebResult = NonNullable<Message["web"]>;

type Articles = Reader["library"]["articles"];
const savedSources = new WeakMap<Articles, Set<string>>();

function hasSaved(articles: Articles, url: string) {
  let saved = savedSources.get(articles);
  if (!saved) {
    saved = new Set(articles.filter((a) => a.saved).map((a) => a.url));
    savedSources.set(articles, saved);
  }
  return saved.has(url);
}

function WebSourceRow({ source }: { source: WebResult["sources"][number] }) {
  const { busy, notice, run } = useAction();
  const { library } = useReader();
  const saved = hasSaved(library.articles, source.url);
  const url = safeUrl(source.url);
  if (!url) {
    return null;
  }
  const label = saved ? "保存済み" : "あとで読むに追加";
  const save = () =>
    run(async () => {
      await request("later", { url });
      await sync();
    });
  return (
    <>
      <div className="web-source">
        <a href={url} target="_blank" rel="noreferrer noopener">
          <span>
            {source.title}
            <small>{new URL(url).hostname}</small>
          </span>
          <ArrowUpRight />
        </a>
        <button
          type="button"
          className="result-save"
          aria-label={label}
          title={label}
          disabled={busy || saved}
          onClick={save}
        >
          <Bookmark fill={saved ? "currentColor" : "none"} />
        </button>
      </div>
      {notice}
    </>
  );
}

function WebSources({ web }: { web: WebResult }) {
  const [expanded, setExpanded] = useState(false);
  const label = web.query ? `Web 検索 · ${web.query}` : "参照ページ";
  const count = web.sources.length;
  if (!count) {
    return <small className="hint">{label} · 引用なし</small>;
  }
  return (
    <section className="web-sources" aria-label="Web の出典">
      <div className="web-topic">
        <Globe />
        {label}
      </div>
      {(expanded ? web.sources : web.sources.slice(0, 1)).map((source) => (
        <WebSourceRow key={source.url} source={source} />
      ))}
      {count > 1 && (
        <button
          className="result-more"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "出典を閉じる" : `ほかの出典（${count - 1} 件）`}
        </button>
      )}
    </section>
  );
}

function SaveAnswer({ row }: { row: Message }) {
  const { notify, panel, open } = useReader();
  const article = panel?.kind === "chat" ? panel.article : undefined;
  if (!article || row.role === "user" || !row.text.trim()) {
    return null;
  }
  return (
    <button
      type="button"
      aria-label="回答をメモに追加"
      title="回答をメモに追加"
      onClick={async () => {
        if (row.text.length > 4000) {
          notify("メモは4,000文字までです");
          return;
        }
        if (
          await persistEdits(
            op(article, {
              field: "memo",
              value: {
                id: crypto.randomUUID(),
                kind: "ai",
                text: row.text.trim(),
                createdAt: Date.now(),
              },
            })
          )
        ) {
          open({ kind: "memos" });
        }
      }}
    >
      <NotebookPen />
    </button>
  );
}

export function Answer({ row }: { row: Message }) {
  const { notify } = useReader();
  if (row.agent && !row.web && !row.pending) {
    return <AgentReply row={row} turn={row.agent} />;
  }
  if (row.pending) {
    return (
      <output className="hint">
        {row.text.endsWith("中") ? row.text : "回答を作成中"}…
      </output>
    );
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
      {row.web && <WebSources web={row.web} />}
      <div className="answer-tools">
        <SaveAnswer row={row} />
        {row.citations.length > 0 && (
          <details>
            <summary>出典 {row.citations.length} 件</summary>
            <Citations items={row.citations} />
          </details>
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
export function useWebSearch(disabled: boolean) {
  const [web, setWeb] = useState(
    () => localStorage.getItem("yomu.webSearch") !== "off"
  );
  return {
    web,
    webToggle: (
      <button
        type="button"
        className="chat-web"
        disabled={disabled}
        aria-label="Web 検索"
        aria-pressed={web}
        title="必要に応じて Web を検索し、指定した URL を読み取ります"
        onClick={() => {
          localStorage.setItem("yomu.webSearch", web ? "off" : "on");
          setWeb(!web);
        }}
      >
        <Globe aria-hidden="true" />
        <span>Web</span>
      </button>
    ),
  };
}

function useChatInput(
  initial: string | undefined,
  enabled: boolean,
  limit: number,
  lastId: string | undefined,
  submit: (text: string, web: boolean) => Promise<void>
) {
  const { busy, notice, run } = useAction();
  const { web, webToggle } = useWebSearch(busy || !enabled);
  const [question, setQuestion] = useState(initial ?? "");
  const [pending, setPending] = useState<{ text: string; after?: string }>();
  const canSend = (text: string) =>
    enabled && !busy && Boolean(text.trim()) && text.trim().length <= limit;
  const send = (suggestion?: string) => {
    const text = (suggestion ?? question).trim();
    if (!canSend(text)) {
      return;
    }
    return run(async () => {
      setPending({ text, after: lastId });
      await submit(text, web);
      if (suggestion === undefined) {
        setQuestion("");
      }
    });
  };
  // Only a click on a brief creates a chat with an initial question.
  const started = useRef(false);
  const sendInitial = useEffectEvent(() => {
    void send();
  });
  useEffect(() => {
    if (initial && !started.current) {
      started.current = true;
      sendInitial();
    }
  }, [initial]);
  return {
    busy,
    notice,
    question,
    setQuestion,
    // Sync may publish the new messages before the request finishes.
    outgoing: pending?.after === lastId ? pending?.text : undefined,
    canSend,
    send,
    webToggle,
  };
}

function validDestination(
  panel: ChatPanel,
  source: SourceOption["body"] | undefined,
  providers: string[],
  provider: string
) {
  return (
    providers.includes(provider) &&
    Boolean(panel.agent || source) &&
    (source?.selection?.length ?? 0) <= 8000
  );
}

// A response may arrive after this sheet was closed. Only the mounted conversation
// can put its new thread in the address bar. Never replay a suggested question.
function useNewThread(panel: ChatPanel) {
  const { open } = useReader();
  const [created, setCreated] = useState<string>();
  const show = useEffectEvent((thread: string) => {
    open({ kind: "chat", agent: panel.agent, article: panel.article, thread });
  });
  useEffect(() => {
    if (created) {
      show(created);
    }
  }, [created]);
  return setCreated;
}

function useChat(panel: ChatPanel) {
  const reader = useReader();
  const providers = generalProviders(reader.library.settings);
  const { thread } = panel;
  const setThread = useNewThread(panel);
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
  const [history, setHistory] = useState<string[]>([]);
  const switched = Boolean(previous && previous !== provider);
  const choices = panel.agent ? [] : documents(panel, messages, reader);
  const source = choices[scope]?.body;
  const input = useChatInput(
    panel.suggestion,
    !waiting && validDestination(panel, source, providers, provider),
    panel.agent ? 3000 : 6000,
    messages.at(-1)?.id,
    async (text, web) => {
      const answer = panel.agent
        ? await request<Message>("agent", {
            provider,
            web,
            question: text,
            thread,
          })
        : await request<Message>("chat", {
            provider,
            usage,
            web,
            question: text,
            thread: switched && !history.length ? undefined : thread,
            history: switched ? history : undefined,
            ...source,
          });
      await sync();
      if (thread !== answer.thread) {
        setThread(answer.thread);
      }
      setHistory([]);
    }
  );
  return {
    ...input,
    agent: panel.agent,
    providers,
    messages,
    provider,
    scope,
    setScope,
    history,
    setHistory,
    switched,
    choices,
    source,
  };
}

function ContextChooser({ chat }: { chat: ReturnType<typeof useChat> }) {
  const { provider, providers, busy, scope, setScope, choices, source } = chat;
  const { preview, open } = useReader();
  return (
    <div className="chat-source">
      {source?.selection && (
        <blockquote>
          {source.selection}
          {source.selection.length > 8000 && (
            <p className="danger">8,000 文字以内の範囲を選択してください。</p>
          )}
        </blockquote>
      )}
      {!providers.includes(provider) && (
        <p className="hint">AI の設定でプロファイルを確認してください。</p>
      )}
      <Select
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
      </Select>
      {!source && (
        <p>出典がありません。記事から新規の質問を開始してください。</p>
      )}
    </div>
  );
}
function chatTitle(panel: ChatPanel) {
  if (panel.agent) {
    return "AI アシスタント";
  }
  return panel.article ? "記事に質問" : "AI に質問";
}

function AgentIntro({ chat }: { chat: ReturnType<typeof useChat> }) {
  if (!chat.providers.includes(chat.provider)) {
    return <p className="hint">AI の設定でプロファイルを確認してください。</p>;
  }
  if (
    chat.busy ||
    chat.messages.length ||
    !chat.providers.includes(chat.provider)
  ) {
    return null;
  }
  return (
    <p className="hint">
      記事を探したり、URL
      を登録したり、設定を変えられます。変更前に内容を確認できます。
    </p>
  );
}

function suggestedQuestions(chat: ReturnType<typeof useChat>) {
  if (chat.agent) {
    return [
      "未読の記事を探して",
      "いまの設定を教えて",
      "朝のブリーフィングを 08:00 に変更して",
    ];
  }
  return chat.source?.selection
    ? ["ここはどういう意味？", "具体例で説明して", "やさしく言い換えて"]
    : ["要点を教えて", "具体例で説明して", "背景を知りたい"];
}

function ChatPrompts({ chat }: { chat: ReturnType<typeof useChat> }) {
  if (
    chat.busy ||
    chat.messages.length ||
    !chat.providers.includes(chat.provider)
  ) {
    return null;
  }
  const prompts = suggestedQuestions(chat);
  return (
    <div className="chat-prompts">
      {prompts.map((text) => (
        <button
          type="button"
          key={text}
          title="AI に送信"
          disabled={!chat.canSend(text)}
          onClick={() => {
            void chat.send(text);
          }}
        >
          {text}
          <ArrowUp aria-hidden="true" size={16} />
        </button>
      ))}
    </div>
  );
}

export function Chat({ panel }: { panel: ChatPanel }) {
  const chat = useChat(panel);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!panel.suggestion) {
      input.current?.focus();
    }
  }, [panel.suggestion]);
  const { busy, question, setQuestion } = chat;
  const invalid = !chat.canSend(question);
  return (
    <Sheet title={chatTitle(panel)} side>
      <form
        className="chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!invalid) {
            void chat.send();
          }
        }}
      >
        {panel.agent ? (
          <AgentIntro chat={chat} />
        ) : (
          <ContextChooser chat={chat} />
        )}
        {!panel.agent && chat.switched && <Transfer {...chat} />}
        <Transcript
          messages={chat.messages}
          sending={busy ? chat.outgoing : undefined}
        />
        <ChatPrompts chat={chat} />
        {chat.notice}
        <div className="chat-input">
          {chat.webToggle}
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
            maxLength={panel.agent ? 3000 : 6000}
            placeholder={panel.agent ? "依頼や URL を入力" : "質問する"}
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
