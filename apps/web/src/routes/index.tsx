import { useLocalStorage, useMediaQuery } from "@mantine/hooks";
import { QueryClientProvider } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, CloudOff, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";

import { Blank, useAction } from "../components/common";
import { ArticleList } from "../components/list";
import { Panels } from "../components/panels";
import { Shelf } from "../components/shelf";
import { Story, useRevision } from "../components/story";
import { Brand } from "../components/ui/brand";
import { Action, IconButton } from "../components/ui/controls";
import { WikiPage } from "../components/wiki";
import { op } from "../lib/library";
import type { Article, Snapshot } from "../lib/library";
import { enqueue, pair, queries, sync, useSession } from "../lib/session";
import type { Panel, Place, Reader } from "../lib/view";
import { articlesIn, useReader, ReaderContext } from "../lib/view";

const FixtureSwitch = import.meta.env.DEV
  ? lazy(() => import("../testing/switch"))
  : undefined;
export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): Place => {
    const result: Place = {};
    for (const key of [
      "view",
      "filter",
      "q",
      "item",
      "revision",
      "p",
      "data",
    ] as const) {
      const value = search[key];
      if (typeof value === "string" && value.length <= 2048) {
        result[key] = value;
      }
    }
    return result;
  },
  component: Home,
});

function Pair() {
  const { busy, notice, run } = useAction();
  return (
    <main className="start">
      <form
        className="pair"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void run(() =>
            pair(
              String(data.get("code")).replaceAll(" ", ""),
              String(data.get("name"))
            )
          );
        }}
      >
        <Brand />
        <h1>このブラウザーを登録</h1>
        <p>
          ほかの端末で「登録端末」を開き、コードを発行してください。初回はサーバーで発行できます。
        </p>
        <label>
          端末名
          <input
            name="name"
            autoComplete="off"
            defaultValue="Web"
            required
            maxLength={120}
          />
        </label>
        <label>
          使い切りコード
          <input
            name="code"
            placeholder="例　74A1 C210 9E3B 5F60"
            autoComplete="one-time-code"
            required
            maxLength={128}
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        {notice}
        <Action primary disabled={busy} type="submit">
          {busy ? "登録中…" : "ライブラリを開く"} <ArrowRight />
        </Action>
      </form>
    </main>
  );
}
function Home() {
  const session = useSession();
  const [theme, setTheme] = useLocalStorage({
    key: "theme",
    defaultValue: "auto",
  });
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const dark = theme === "dark" || (theme === "auto" && Boolean(prefersDark));
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  if (session.status === "login") {
    return <Pair />;
  }
  if (!session.library) {
    return (
      <main className="start">
        <div className="waiting">
          <Brand />
          {session.error || session.offline ? (
            <>
              <p>{session.error || "オフラインです。"}</p>
              <Action onClick={() => sync()}>再接続</Action>
            </>
          ) : (
            <p>同期しています…</p>
          )}
        </div>
      </main>
    );
  }
  return (
    <QueryClientProvider client={queries}>
      <Workspace
        session={session}
        library={session.library}
        dark={dark}
        toggle={() => setTheme(dark ? "light" : "dark")}
      />
    </QueryClientProvider>
  );
}

type Session = ReturnType<typeof useSession>;
function useSelection(library: Snapshot, place: Place) {
  const { view, filter, q, item } = place;
  const results = useMemo(
    () => articlesIn(library, { view, filter, q }),
    [library, view, filter, q]
  );
  const issue = library.issues.find(
    (row) => view === "issue" && row.id === filter
  );
  if (view === "wiki") {
    return {
      results,
      currentPage: item
        ? library.pages.find((page) => page.id === item)
        : library.pages[0],
    };
  }
  const current = item
    ? library.articles.find((article) => article.id === item)
    : results[0];
  return { results, current, issue };
}
function useArticle(selection: ReturnType<typeof useSelection>, place: Place) {
  const { current, issue } = selection;
  const pinnedIssue = issue?.items.find(
    (row) => row.articleId === current?.id
  )?.revision;
  const [pin, setPin] = useState(current);
  const pinned = pin?.id === current?.id ? pin : current;
  if (pin !== pinned) {
    setPin(pinned);
  }
  const requested = Number(place.revision) || pinnedIssue || pinned?.revision;
  return useRevision(current, requested);
}
function useMarkRead(place: Place, current?: Article) {
  const lastOpened = useRef<string | undefined>(undefined);
  const { item } = place;
  useEffect(() => {
    if (item && current && !current.read && lastOpened.current !== item) {
      void enqueue(op(current, "read", true));
    }
    lastOpened.current = item;
  }, [item, current]);
}
function useNavigation(library: Snapshot, open: Reader["open"]) {
  const go = Route.useNavigate();
  const place = Route.useSearch();
  const selection = useSelection(library, place);
  const { current, results, issue } = selection;
  const { article: active, error } = useArticle(selection, place);
  useMarkRead(place, current);
  const [focus, setFocus] = useState(false);
  const index = results.findIndex((row) => row.id === current?.id);
  const navigate = (next: Place, replace = false) => {
    open();
    if (!next.item) {
      setFocus(false);
    }
    void go({ search: { ...next, data: place.data }, replace });
  };
  const { view, filter, q } = place;
  const select = (row: Article) => {
    const revision =
      issue?.items.find((entry) => entry.articleId === row.id)?.revision ??
      row.revision;
    navigate({ view, filter, q, item: row.id, revision: String(revision) });
  };
  const back = () => navigate({ view, filter, q }, true);
  const step = (delta: number) => {
    const next = results[index + delta];
    if (next) {
      select(next);
    }
  };
  return {
    ...selection,
    place,
    active,
    error,
    focus,
    setFocus,
    index,
    navigate,
    select,
    step,
    back,
  };
}
type Navigation = ReturnType<typeof useNavigation>;
function ignoreShortcut(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey ||
    event.defaultPrevented
  ) {
    return true;
  }
  return (
    event.target instanceof HTMLElement &&
    event.target.closest("input,textarea,select,[contenteditable=true]")
  );
}
function useKeyboard(
  nav: Navigation,
  panel: Panel | undefined,
  open: Reader["open"]
) {
  const tight = useMediaQuery("(max-width: 679px)");
  const { active, focus, setFocus, place, back, results, step, select } = nav;
  useEffect(() => {
    const move = (delta: number) => {
      if (tight && !place.item && results.length) {
        select(results[0]);
      } else {
        step(delta);
      }
    };
    const commands = new Map<string, () => void>([
      ["/", () => open({ kind: "search" })],
      ["?", () => open({ kind: "keys" })],
      ["j", () => move(1)],
      ["k", () => move(-1)],
      ["escape", () => (focus ? setFocus(false) : back())],
    ]);
    if (active) {
      commands.set("s", () => enqueue(op(active, "saved", !active.saved)));
      commands.set("m", () => enqueue(op(active, "read", !active.read)));
      commands.set("f", () =>
        enqueue(op(active, "manual", active.level === "star" ? "off" : "star"))
      );
      commands.set("r", () => open({ kind: "taste", article: active }));
    }
    const keys = (event: KeyboardEvent) => {
      if (panel || ignoreShortcut(event)) {
        return;
      }
      const key = event.key.toLowerCase();
      const action = commands.get(key);
      if (!action || (event.repeat && !["j", "k"].includes(key))) {
        return;
      }
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
}
function ReadingPane({ nav }: { nav: Navigation }) {
  const {
    currentPage,
    active,
    current,
    place,
    focus,
    step,
    index,
    results,
    navigate,
    setFocus,
    back,
  } = nav;
  if (currentPage) {
    return <WikiPage page={currentPage} back={back} />;
  }
  if (!active) {
    return <Missing nav={nav} />;
  }
  return (
    <Story
      key={JSON.stringify([active.id, active.revision, place.p])}
      article={active}
      latest={current?.revision ?? active.revision}
      focus={focus}
      toggleFocus={() => setFocus(!focus)}
      back={back}
      step={step}
      prev={index > 0}
      next={index + 1 < results.length}
      onLatest={() =>
        navigate({
          ...place,
          revision: String(current?.revision),
          p: undefined,
        })
      }
    />
  );
}
function Missing({ nav }: { nav: Navigation }) {
  const { error, place, back } = nav;
  const empty =
    place.view === "wiki"
      ? "ページを選んでください。"
      : "読みたい記事を選んでください。";
  const label = place.item ? "この記事は見つかりません。" : empty;
  return (
    <Blank title={error || label}>
      {place.item && <Action onClick={back}>一覧に戻る</Action>}
    </Blank>
  );
}
function Status({ session, toast }: { session: Session; toast: string }) {
  const { open } = useReader();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setPending(Boolean(session.pending)),
      session.pending ? 1200 : 0
    );
    return () => window.clearTimeout(timeout);
  }, [session.pending]);
  if (!(
    toast ||
    session.offline ||
    session.conflicts.length ||
    session.error ||
    pending
  )) {
    return null;
  }
  return (
    <output className="toast">
      {toast || <StatusMessage session={session} open={open} />}
    </output>
  );
}
function StatusMessage({
  session,
  open,
}: {
  session: Session;
  open: Reader["open"];
}) {
  return (
    <>
      {session.offline && <CloudOff />}
      {session.error || (session.offline ? "オフライン" : "")}
      {session.pending > 0 && <span>未同期 {session.pending} 件</span>}
      {session.conflicts.length > 0 && (
        <button type="button" onClick={() => open({ kind: "conflicts" })}>
          競合を確認（{session.conflicts.length}）
        </button>
      )}
      <IconButton label="同期" onClick={() => sync()}>
        <RefreshCw />
      </IconButton>
    </>
  );
}
function Workspace({
  library,
  session,
  dark,
  toggle,
}: {
  library: Snapshot;
  session: Session;
  dark: boolean;
  toggle: () => void;
}) {
  const [panel, setPanel] = useState<Panel>();
  const open = setPanel;
  const [toast, setToast] = useState("");
  const notify = setToast;
  const [font] = useLocalStorage({
    key: "reader-font",
    defaultValue: "normal",
  });
  const nav = useNavigation(library, open);
  const {
    place,
    results,
    active,
    navigate,
    select,
    currentPage,
    current,
    focus,
  } = nav;
  useKeyboard(nav, panel, open);
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timeout = window.setTimeout(() => notify(""), 3000);
    return () => window.clearTimeout(timeout);
  }, [toast, notify]);
  const sourcesById = useMemo(
    () =>
      new Map(
        library.sources.map((source, index) => [source.id, { source, index }])
      ),
    [library.sources]
  );
  const articlesById = useMemo(
    () => new Map(library.articles.map((article) => [article.id, article])),
    [library.articles]
  );
  const reader = useMemo<Reader>(
    () => ({
      library,
      sourcesById,
      articlesById,
      place,
      results,
      active,
      panel,
      navigate,
      open,
      notify,
      deviceId: session.deviceId,
      conflicts: session.conflicts,
      visit: (citation) =>
        navigate({
          view: "all",
          item: citation.articleId,
          revision: String(citation.revision),
          p: String(citation.paragraph),
        }),
    }),
    [
      library,
      sourcesById,
      articlesById,
      place,
      results,
      active,
      panel,
      navigate,
      open,
      notify,
      session.deviceId,
      session.conflicts,
    ]
  );
  return (
    <ReaderContext.Provider value={reader}>
      <div
        className="workspace"
        data-focused={focus}
        data-open={Boolean(place.item)}
        data-font={font}
      >
        <Shelf dark={dark} toggle={toggle} />
        <ArticleList
          key={JSON.stringify([place.view, place.filter, place.q])}
          current={currentPage?.id ?? current?.id}
          select={select}
        />
        <main className="reader">
          <ReadingPane nav={nav} />
        </main>
      </div>
      {panel && (
        <Panels key={panel.kind} panel={panel} dark={dark} toggle={toggle} />
      )}
      <Status toast={toast} session={session} />
      {FixtureSwitch && place.data && (
        <Suspense>
          <FixtureSwitch />
        </Suspense>
      )}
    </ReaderContext.Provider>
  );
}
