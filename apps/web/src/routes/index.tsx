import { useLocalStorage, useMediaQuery } from "@mantine/hooks";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createFileRoute,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";

import { Commands } from "../components/commands";
import { Blank, useAction } from "../components/common";
import { Connection, PairForm, SyncNotice } from "../components/connection";
import { ArticleList } from "../components/list";
import { Panels } from "../components/panels";
import { AudioWorkspace } from "../components/playback";
import { Shelf } from "../components/shelf";
import { Story, useRevision } from "../components/story";
import { Action } from "../components/ui/controls";
import { op } from "../lib/library";
import type { Article, Snapshot } from "../lib/library";
import {
  displayAt,
  panelAt,
  readPlace,
  withoutPanel,
  withPanel,
} from "../lib/place";
import { enqueue, pair, queries, sync, useSession } from "../lib/session";
import type { Panel, Place, Reader, ReadingTools } from "../lib/view";
import {
  articlesIn,
  useReader,
  useLibraryIndex,
  ReaderContext,
} from "../lib/view";

const FixtureSwitch = import.meta.env.DEV
  ? lazy(() => import("../testing/switch"))
  : undefined;
export const Route = createFileRoute("/")({
  validateSearch: readPlace,
  component: Home,
});

function Pair() {
  const { busy, error, run } = useAction();
  return (
    <PairForm
      busy={busy}
      error={error}
      submit={(code, name) => run(() => pair(code, name))}
    />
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
      <Connection
        error={session.error}
        offline={session.offline}
        retry={sync}
      />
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
  const fallback =
    place.view === "archive" ? current?.reading?.revision : pinnedIssue;
  return useRevision(current, versionToRead(current, pinned, place, fallback));
}
function expanded(current: Article, pinned?: Article) {
  return (
    current.content === "full" &&
    (pinned?.content !== "full" ||
      Boolean(current.episode?.starts && !pinned?.episode?.starts))
  );
}
function versionToRead(
  current: Article | undefined,
  pinned: Article | undefined,
  place: Place,
  fallback?: number
) {
  if (!current) {
    return;
  }
  if (expanded(current, pinned) && !fallback && !place.p && !place.mark) {
    return current.revision;
  }
  return Number(place.revision) || fallback || pinned?.revision;
}
// Pin explicit references, but let an ordinary excerpt follow its full
// version even if the tab is reloaded after expansion.
function revisionForUrl(row: Article, pinned?: number) {
  if (pinned !== undefined) {
    return String(pinned);
  }
  if (["partial", "queued", "fetching"].includes(row.content ?? "")) {
    return;
  }
  return String(row.revision);
}
function useMarkRead(place: Place, current?: Article) {
  const lastOpened = useRef<string | undefined>(undefined);
  const { item } = place;
  useEffect(() => {
    if (item && current && !current.read && lastOpened.current !== item) {
      void enqueue(op(current, { field: "read", value: true }));
    }
    lastOpened.current = item;
  }, [item, current]);
}
declare module "@tanstack/react-router" {
  interface HistoryState {
    dismissPanel?: boolean;
  }
}

function usePanels(place: Place, active?: Article) {
  const go = Route.useNavigate();
  const router = useRouter();
  const dismiss = useLocation({
    select: (location) => location.state.dismissPanel,
  });
  const [local, setLocal] = useState<{ place: Place; panel: Panel }>();
  if (local && local.place !== place) {
    setLocal(undefined);
  }
  const panel = local?.place === place ? local.panel : panelAt(place, active);
  const close = () => {
    if (local || !place.panel) {
      return;
    }
    if (dismiss) {
      router.history.back();
    } else {
      void go({
        search: withoutPanel(place),
        replace: true,
        resetScroll: false,
      });
    }
  };
  const open: Reader["open"] = (next) => {
    setLocal(undefined);
    if (!next) {
      close();
      return;
    }
    const search = withPanel(place, next, active);
    if (!search) {
      setLocal({ place, panel: next });
      return;
    }
    void go({
      search,
      replace: Boolean(place.panel),
      state: { dismissPanel: !place.panel || dismiss },
      resetScroll: false,
    });
  };
  return { panel, open };
}

function useNavigation(library: Snapshot) {
  const go = Route.useNavigate();
  const place = Route.useSearch();
  const selection = useSelection(library, place);
  const { current, results, issue } = selection;
  const { article: active, error } = useArticle(selection, place);
  useMarkRead(place, current);
  const { panel, open } = usePanels(place, active);
  const focus = place.focus === "1";
  const index = results.findIndex((row) => row.id === current?.id);
  const navigate = (next: Place, replace = false) => {
    void go({
      search: { ...next, data: place.data },
      replace,
      resetScroll: false,
    });
  };
  const setFocus = (on: boolean) => {
    if (active) {
      navigate(displayAt(place, active, { focus: on ? "1" : undefined }));
    }
  };
  const { view, filter, q } = place;
  const select = (row: Article) => {
    const pinned =
      issue?.items.find((entry) => entry.articleId === row.id)?.revision ??
      (view === "archive" ? row.reading?.revision : undefined);
    navigate({
      view,
      filter,
      q,
      item: row.id,
      focus: place.focus,
      revision: revisionForUrl(row, pinned),
    });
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
    panel,
    open,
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
function ReadingPane({ nav }: { nav: Navigation }) {
  const {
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
          mark: undefined,
          translation: undefined,
          p: undefined,
        })
      }
    />
  );
}
function Missing({ nav }: { nav: Navigation }) {
  const { error, place, back } = nav;
  if (place.view === "podcasts") {
    return (
      <Blank
        podcast
        title={
          error ||
          (place.item
            ? "このエピソードは見つかりません。"
            : "番組を購読すると、新しいエピソードがここに届きます。")
        }
      >
        {place.item && <Action onClick={back}>一覧に戻る</Action>}
      </Blank>
    );
  }
  const empty = "読みたい記事を選んでください。";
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
      {toast || (
        <SyncNotice
          pending={session.pending}
          error={session.error}
          offline={session.offline}
          conflicts={session.conflicts.length}
          resolve={() => open({ kind: "conflicts" })}
          retry={sync}
        />
      )}
    </output>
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
  const memoDrafts = useMemo(() => new Map<string, string>(), []);
  const [toast, setToast] = useState("");
  const notify = setToast;
  const [font] = useLocalStorage({
    key: "reader-font",
    defaultValue: "normal",
  });
  const nav = useNavigation(library);
  const { panel, open } = nav;
  const { place, results, active, navigate, select, current, focus } = nav;
  const tight = useMediaQuery("(max-width: 679px)");
  const move = (delta: number) => {
    if (tight && !place.item && results.length) {
      select(results[0]);
    } else {
      nav.step(delta);
    }
  };
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timeout = window.setTimeout(() => notify(""), 3000);
    return () => window.clearTimeout(timeout);
  }, [toast, notify]);
  const { sourcesById, articlesById } = useLibraryIndex(library);
  const tools = useRef<ReadingTools | null>(null);
  const reader = useMemo<Reader>(
    () => ({
      library,
      memoDrafts,
      tools,
      mediaUrl: (target, original) =>
        import.meta.env.DEV && place.data ? original : `/v1/media/${target}`,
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
      memoDrafts,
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
      <AudioWorkspace>
        <Commands
          move={move}
          back={() => (focus ? nav.setFocus(false) : nav.back())}
        />
        <div
          className="workspace"
          data-focused={focus}
          data-open={Boolean(place.item)}
          data-font={font}
        >
          <Shelf dark={dark} toggle={toggle} />
          <ArticleList
            key={JSON.stringify([place.view, place.filter, place.q])}
            current={current?.id}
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
      </AudioWorkspace>
    </ReaderContext.Provider>
  );
}
