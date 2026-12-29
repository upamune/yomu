// Storybook only. Compare article-first, sheet and tab layouts with ?variant=A|B|C.
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Languages,
  ListMinus,
  MessageCircle,
  Moon,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";

import { Brand } from "../../src/components/ui/brand";
import { Appearance } from "../appearance";
import { copy, readings } from "./fixture";

import "./study.css";

const variants = ["A", "B", "C"] as const;
const names = { A: "本文内", B: "シート", C: "タブ" };
type Variant = (typeof variants)[number];
type Data = keyof typeof readings;
type Brief = (typeof readings)[Data]["brief"];
const views = ["本文", "要約", "質問"] as const;
const modes = { original: "原文", translating: "翻訳中", bilingual: "対訳" };
type Mode = keyof typeof modes;
interface Props {
  variant: Variant;
  data: Data;
  mode: Mode;
}

function initialVariant(fallback: Variant) {
  const url = new URL(window.location.href);
  return (
    variants.find((v) => v === url.searchParams.get("variant")) ?? fallback
  );
}

function Switcher({
  variant,
  choose,
  stress,
  onStress,
}: {
  variant: Variant;
  choose: (v: Variant) => void;
  stress: boolean;
  onStress: () => void;
}) {
  const { dark, toggle } = useContext(Appearance);
  function move(step: number) {
    choose(
      variants[
        (variants.indexOf(variant) + step + variants.length) % variants.length
      ]
    );
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("textarea,input,select,[contenteditable]")
      ) {
        return;
      }
      if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) {
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        move(e.key === "ArrowLeft" ? -1 : 1);
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  return (
    <nav className="bs-switch" aria-label="デザイン案を比較">
      <button type="button" aria-label="前の案" onClick={() => move(-1)}>
        <ChevronLeft />
      </button>
      {variants.map((v) => (
        <button
          className="bs-option"
          key={v}
          type="button"
          aria-label={`${v} ${names[v]}`}
          aria-pressed={v === variant}
          onClick={() => choose(v)}
        >
          <b>{v}</b>
          <span>{names[v]}</span>
        </button>
      ))}
      <button type="button" aria-label="次の案" onClick={() => move(1)}>
        <ChevronRight />
      </button>
      <i />
      <button
        type="button"
        aria-label="長い記事と質問"
        title="長い記事と質問"
        aria-pressed={stress}
        onClick={onStress}
      >
        <SlidersHorizontal />
      </button>
      <button
        type="button"
        aria-label={dark ? "ライトモード" : "ダークモード"}
        onClick={toggle}
      >
        {dark ? <Sun /> : <Moon />}
      </button>
    </nav>
  );
}

function Summary({
  brief,
  numbered = false,
}: {
  brief: Brief;
  numbered?: boolean;
}) {
  const lines = brief.summary.split(/(?<=。)/u);
  return (
    <>
      {numbered ? (
        <ol className="bs-points">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      ) : (
        <p className="bs-lead">{brief.summary}</p>
      )}
      {numbered && <Topics brief={brief} />}
    </>
  );
}
function Topics({ brief }: { brief: Brief }) {
  return (
    <details className="bs-topics">
      <summary>
        キーワード
        <ChevronDown />
      </summary>
      <p>{brief.topics.join("　/　")}</p>
    </details>
  );
}

function Questions({ brief, ask }: { brief: Brief; ask: (q: string) => void }) {
  return (
    <div className="bs-questions">
      {brief.questions.map((q) => (
        <button type="button" key={q} onClick={() => ask(q)}>
          <span>{q}</span>
          <ArrowUpRight />
        </button>
      ))}
    </div>
  );
}

function InlineBrief({
  brief,
  ask,
}: {
  brief: Brief;
  ask: (q: string) => void;
}) {
  return (
    <details className="bs-inline" open>
      <summary>
        <ListMinus />
        要約
        <ChevronDown />
      </summary>
      <Summary brief={brief} />
      <h3>この記事に質問</h3>
      <Questions brief={brief} ask={ask} />
      <Topics brief={brief} />
    </details>
  );
}

function Body({ mode, highlight }: { mode: Mode; highlight: number }) {
  const done = mode === "bilingual" ? copy.length : 2;
  return (
    <div className="bs-copy">
      {copy.map(([original, ja], i) => (
        <section
          key={original}
          data-line={i}
          data-mark={highlight === i}
          tabIndex={-1}
        >
          <p lang="en">{original}</p>
          {mode !== "original" && i < done && <p className="bs-ja">{ja}</p>}
        </section>
      ))}
    </div>
  );
}

function Display({
  mode,
  setMode,
}: {
  mode: Mode;
  setMode: (m: Mode) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      const menu = ref.current;
      if (menu?.open && e.key === "Escape") {
        e.stopPropagation();
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    }
    function dismiss(e: Event) {
      const menu = ref.current;
      if (menu?.open && e.target instanceof Node && !menu.contains(e.target)) {
        menu.open = false;
      }
    }
    document.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, []);
  return (
    <details className="bs-display" ref={ref}>
      <summary aria-label={`翻訳と本文の表示　${modes[mode]}`}>
        <Languages />
        <span>{modes[mode]}</span>
        {mode === "translating" && <b>2 / {copy.length}</b>}
        <ChevronDown />
      </summary>
      <div>
        {(Object.keys(modes) as Mode[]).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => {
              setMode(m);
              if (ref.current) {
                ref.current.open = false;
              }
            }}
          >
            {modes[m]}
            {m === mode && <Check />}
          </button>
        ))}
      </div>
    </details>
  );
}

type Panel = "summary" | "question" | null;
const answers = [
  {
    line: 4,
    body: "どのライブラリも、ビルドのたびに書き換わるファイルを参照していました。本文の一語を直すだけでも、そのファイルに依存する全体が再ビルドされました。",
  },
  {
    line: 5,
    body: "バージョン情報の参照を、実際に表示する実行ファイルに移しました。リビジョンを追跡できるまま、再ビルドの対象は二つのモジュールに減りました。",
  },
  {
    line: 2,
    body: "手元のパソコンで同じ編集を繰り返し、コンパイラが処理したモジュール名を記録しました。",
  },
];
function Conversation({
  title,
  brief,
  draft,
  edit,
  go,
}: {
  title: string;
  brief: Brief;
  draft: string;
  edit: (s: string) => void;
  go: (i: number) => void;
}) {
  const [sent, setSent] = useState("");
  const answer = answers[brief.questions.indexOf(sent)];
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  return (
    <>
      <div className="bs-scroll">
        {sent && (
          <div aria-live="polite">
            <p className="bs-sent">{sent}</p>
            {answer ? (
              <>
                <p className="bs-answer">{answer.body}</p>
                <button
                  type="button"
                  className="bs-cite"
                  onClick={() => go(answer.line)}
                >
                  本文の第{answer.line + 1}段落を読む
                  <ArrowUpRight />
                </button>
              </>
            ) : (
              <p className="bs-answer">
                この試作では質問例にだけ回答します。入力内容は外部に送信されません。
              </p>
            )}
          </div>
        )}
        {!sent && draft && (
          <div className="bs-quote">
            <h3>質問する記事</h3>
            <p lang="en">{title}</p>
            <p>{brief.summary.split("。")[0]}。</p>
          </div>
        )}
        {!sent && !draft && (
          <>
            <h3>質問の例</h3>
            <Questions
              brief={brief}
              ask={(q) => {
                edit(q);
                field.current?.focus();
              }}
            />
          </>
        )}
      </div>
      <form
        className="bs-compose"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) {
            setSent(draft.trim());
            edit("");
          }
        }}
      >
        <textarea
          rows={2}
          aria-label="質問文"
          ref={field}
          value={draft}
          maxLength={6000}
          onChange={(e) => edit(e.target.value)}
          placeholder="この記事について質問"
          onKeyDown={(e) => {
            if (
              (e.metaKey || e.ctrlKey) &&
              e.key === "Enter" &&
              !e.nativeEvent.isComposing
            ) {
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <button type="submit" disabled={!draft.trim()} aria-label="質問を送信">
          <ArrowUp />
        </button>
      </form>
    </>
  );
}

function PanelHeader({
  panel,
  mobile,
  expanded,
  setExpanded,
  back,
  close,
}: {
  panel: NonNullable<Panel>;
  mobile: boolean;
  expanded: boolean;
  setExpanded: (b: boolean) => void;
  back?: () => void;
  close: () => void;
}) {
  const drag = useRef({ start: 0, height: 0 });
  return (
    <header
      onPointerDown={(e) => {
        if (e.target instanceof Element && e.target.closest("button")) {
          return;
        }
        const sheet = e.currentTarget.parentElement;
        if (!mobile || !sheet) {
          return;
        }
        drag.current = {
          start: e.clientY,
          height: sheet.offsetHeight,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const sheet = e.currentTarget.parentElement;
        if (sheet && mobile && e.currentTarget.hasPointerCapture(e.pointerId)) {
          sheet.style.setProperty(
            "--drag-height",
            `${Math.max(70, drag.current.height + drag.current.start - e.clientY)}px`
          );
        }
      }}
      onLostPointerCapture={(e) =>
        e.currentTarget.parentElement?.style.removeProperty("--drag-height")
      }
      onPointerUp={(e) => {
        if (!mobile || !e.currentTarget.hasPointerCapture(e.pointerId)) {
          return;
        }
        const delta = e.clientY - drag.current.start;
        if (delta < -40) {
          setExpanded(true);
        }
        if (delta > 48) {
          if (expanded) {
            setExpanded(false);
          } else {
            close();
          }
        }
      }}
    >
      {back && (
        <button type="button" aria-label="要約に戻る" onClick={back}>
          <ArrowLeft />
        </button>
      )}
      <h2>{panel === "summary" ? "要約" : "記事に質問"}</h2>
      {mobile && (
        <button
          type="button"
          aria-label={expanded ? "シートを縮小" : "シートを広げる"}
          onClick={() => setExpanded(!expanded)}
          className="bs-expand"
        >
          <ChevronDown />
        </button>
      )}
      <button type="button" aria-label="閉じる" onClick={close}>
        <X />
      </button>
    </header>
  );
}
export function BriefStudy({
  variant: initial,
  data,
  mode: initialMode,
}: Props) {
  const [variant, setVariant] = useState(() => initialVariant(initial));
  const [stress, setStress] = useState(data === "long");
  const { brief, title, source } = readings[stress ? "long" : "demo"];
  const [mode, setMode] = useState(initialMode);
  const [tab, setTab] = useState<(typeof views)[number]>("要約");
  const [panel, setPanel] = useState<Panel>(variant === "B" ? "summary" : null);
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState("");
  const [highlight, setHighlight] = useState(-1);
  const reader = useRef<HTMLDivElement>(null);

  const origin = useRef<HTMLElement | null>(null);

  const [expanded, setExpanded] = useState(false);
  const mobile = useNarrow();
  function choose(v: Variant) {
    setExpanded(false);
    setVariant(v);
    setPanel(v === "B" ? "summary" : null);
    setTab("要約");
    setHighlight(-1);
    reader.current?.scrollTo(0, 0);
    const url = new URL(window.location.href);
    url.searchParams.set("variant", v);
    window.history.replaceState(null, "", url);
  }
  function ask(q: string) {
    if (!panel && document.activeElement instanceof HTMLElement) {
      origin.current = document.activeElement;
    }
    if (q) {
      setDraft(q);
    }
    setPanel("question");
  }
  function close() {
    setExpanded(false);
    setPanel(null);
    requestAnimationFrame(() => {
      if (origin.current?.isConnected) {
        origin.current.focus({ preventScroll: true });
      }
    });
  }
  function go(i: number) {
    setPanel(null);
    setTab("本文");
    setExpanded(false);
    setHighlight(i);
    requestAnimationFrame(() => {
      const target = reader.current?.querySelector<HTMLElement>(
        `[data-line="${i}"]`
      );
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    });
  }
  useEffect(() => {
    function dismiss(e: KeyboardEvent) {
      if (e.key === "Escape" && panel) {
        close();
      }
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  });
  return (
    <main
      className="brief-study"
      data-variant={variant}
      aria-label="記事の要約と質問"
    >
      <div className="bs-stage">
        <div className="bs-reader" inert={mobile && !!panel}>
          <header className="bs-bar">
            <Brand />
            <Display mode={mode} setMode={setMode} />
            <button
              type="button"
              aria-label="あとで読む"
              aria-pressed={saved}
              onClick={() => setSaved(!saved)}
            >
              <Bookmark fill={saved ? "currentColor" : "none"} />
            </button>
            {variant === "B" ? (
              <button
                type="button"
                className="bs-show"
                aria-expanded={panel === "summary"}
                onClick={(e) => {
                  origin.current = e.currentTarget;
                  setPanel(panel === "summary" ? null : "summary");
                }}
              >
                <ListMinus />
                要約
              </button>
            ) : (
              <button
                type="button"
                aria-label="記事に質問"
                onClick={() => ask("")}
              >
                <MessageCircle />
              </button>
            )}
          </header>
          <div className="bs-read" ref={reader}>
            <article>
              <h1 lang="en">{title}</h1>
              <p className="bs-byline">
                {source}
                <span>12月13日</span>
              </p>
              {variant === "A" && <InlineBrief brief={brief} ask={ask} />}
              {variant === "C" && (
                <>
                  <div className="bs-tabs">
                    {views.map((view) => (
                      <button
                        type="button"
                        key={view}
                        aria-pressed={view === tab}
                        onClick={() => setTab(view)}
                      >
                        {view}
                      </button>
                    ))}
                  </div>
                  {tab === "要約" && (
                    <div className="bs-digest">
                      <Summary numbered brief={brief} />
                      <button
                        type="button"
                        className="bs-continue"
                        onClick={() => setTab("本文")}
                      >
                        本文を読む
                        <ArrowUpRight />
                      </button>
                    </div>
                  )}
                  {tab === "質問" && (
                    <>
                      <Questions brief={brief} ask={ask} />
                      <button
                        type="button"
                        className="bs-continue"
                        onClick={() => ask("")}
                      >
                        <MessageCircle />
                        質問を書く
                      </button>
                    </>
                  )}
                </>
              )}
              {(variant !== "C" || tab === "本文") && (
                <Body mode={mode} highlight={highlight} />
              )}
            </article>
          </div>
        </div>
        {panel && (
          <>
            {mobile && (
              <button
                type="button"
                className="bs-backdrop"
                aria-label="本文に戻る"
                tabIndex={-1}
                onClick={close}
              />
            )}
            <aside
              className="bs-panel"
              data-full={expanded}
              aria-label={panel === "summary" ? "要約" : "記事に質問"}
            >
              <PanelHeader
                panel={panel}
                mobile={mobile}
                expanded={expanded}
                setExpanded={setExpanded}
                close={close}
                back={
                  panel === "question" && variant === "B"
                    ? () => setPanel("summary")
                    : undefined
                }
              />
              {panel === "summary" ? (
                <>
                  <div className="bs-scroll">
                    <Summary brief={brief} />
                    <h3>この記事に質問</h3>
                    <Questions brief={brief} ask={ask} />
                    <Topics brief={brief} />
                  </div>
                  <button
                    type="button"
                    className="bs-write"
                    onClick={() => ask("")}
                  >
                    <MessageCircle />
                    {draft || "質問を書く"}
                  </button>
                </>
              ) : (
                <Conversation
                  key={title}
                  title={title}
                  brief={brief}
                  draft={draft}
                  edit={setDraft}
                  go={go}
                />
              )}
            </aside>
          </>
        )}
      </div>
      <Switcher
        variant={variant}
        choose={choose}
        stress={stress}
        onStress={() => {
          setStress(!stress);
          setDraft("");
          reader.current?.scrollTo(0, 0);
        }}
      />
    </main>
  );
}

function useNarrow() {
  const [small, setSmall] = useState(() => window.innerWidth < 940);
  useEffect(() => {
    const query = window.matchMedia("(width < 940px)");
    const changed = () => setSmall(query.matches);
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  return small;
}
