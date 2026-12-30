import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import {
  Search,
  ArticleActions,
  Taste,
  Batch,
} from "../src/components/actions";
import { AISettings } from "../src/components/ai-settings";
import { Chat } from "../src/components/chat";
import { Commands } from "../src/components/commands";
import { Sheet } from "../src/components/common";
import { ArticleList } from "../src/components/list";
import { Annotation, Notes, Research } from "../src/components/notebook";
import { AudioWorkspace } from "../src/components/playback";
import { Shelf } from "../src/components/shelf";
import { Story } from "../src/components/story";
import { Discover } from "../src/components/subscriptions";
import { Editor, Review, WikiPage } from "../src/components/wiki";
import { optimistic } from "../src/lib/library";
import {
  articlesIn,
  useLibraryIndex,
  ReaderContext,
  useReader,
} from "../src/lib/view";
import type { Panel, Place, Reader, ReadingTools } from "../src/lib/view";
import { Appearance } from "./appearance";
import { previewLibrary, sessionFor } from "./preview-ai";
import { subscribe, install } from "./preview-session";

export type Mode =
  | "podcast"
  | "video"
  | "sections"
  | "code"
  | "english"
  | "demo"
  | "worst"
  | "one"
  | "empty"
  | "huge";

function PreviewPanel({ panel }: { panel: Panel }) {
  if (panel.kind === "add") {
    return <Discover later={panel.later} />;
  }
  if (panel.kind === "aiSettings") {
    return <AISettings initial={panel.section} />;
  }
  switch (panel.kind) {
    case "annotation": {
      return <Annotation {...panel} />;
    }
    case "notes": {
      return <Notes />;
    }
    case "research": {
      return <Research />;
    }
    default: {
      return <PreviewMenu panel={panel} />;
    }
  }
}

function PreviewMenu({ panel }: { panel: Panel }) {
  const appearance = useContext(Appearance);
  switch (panel.kind) {
    case "palette":
    case "keys": {
      return null;
    }
    case "chat": {
      return <Chat panel={panel} />;
    }
    case "wiki": {
      return <Editor {...panel} />;
    }
    case "proposal": {
      return <Review proposal={panel.proposal} />;
    }
    case "batch": {
      return <Batch />;
    }
    case "search": {
      return <Search />;
    }
    case "taste": {
      return <Taste article={panel.article} />;
    }
    case "article": {
      return <ArticleActions article={panel.article} />;
    }
    default: {
      return (
        <Sheet title="メニュー" side>
          <Shelf {...appearance} />
        </Sheet>
      );
    }
  }
}

function usePreview(
  mode: Mode,
  initial: Place,
  workspace: boolean,
  initialPanel?: Panel
) {
  const [library, setLibrary] = useState(() =>
    previewLibrary(mode, initial.view === "saved")
  );
  useEffect(() => install(sessionFor(library, setLibrary)), [library]);
  const [place, setPlace] = useState(initial);
  const [panel, setPanel] = useState<Panel | undefined>(initialPanel);
  const [notice, setNotice] = useState("");
  useEffect(
    () =>
      subscribe((ops) => {
        if (ops.some((op) => op.field !== "position")) {
          setLibrary((prev) => optimistic(prev, ops));
        }
      }),
    []
  );
  useEffect(() => {
    if (notice) {
      const timer = window.setTimeout(() => setNotice(""), 1800);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  const { sourcesById, articlesById } = useLibraryIndex(library);
  const results = useMemo(() => articlesIn(library, place), [library, place]);
  const navigate = (to: Place) => {
    setPlace(to);
    setPanel(undefined);
  };
  const tools = useRef<ReadingTools | null>(null);
  const reader: Reader = {
    tools: workspace ? tools : undefined,
    library,
    place,
    panel,
    results,
    sourcesById,
    articlesById,
    navigate,
    notify: setNotice,
    mediaUrl: (_, url) =>
      new URL(url).origin === location.origin && !url.includes("/missing-")
        ? url
        : undefined,
    active: articlesById.get(place.item ?? ""),
    open(next) {
      if (
        next &&
        ![
          "add",
          "aiSettings",
          "annotation",
          "notes",
          "research",
          "search",
          "batch",
          "menu",
          "article",
          "taste",
          "palette",
          "keys",
          "chat",
          "wiki",
          "proposal",
        ].includes(next.kind)
      ) {
        setNotice("この操作はアプリで利用できます。");
        return;
      }
      setPanel(next);
    },
    visit: (citation) =>
      navigate({ item: citation.articleId, p: String(citation.paragraph) }),
    preview: true,
    deviceId: "preview",
    conflicts: [],
  };
  return { reader, notice };
}

const emptyPlace: Place = {};
export function ExampleReader({
  mode = "demo",
  initial = emptyPlace,
  initialPanel,
  workspace = false,
  children,
}: {
  mode?: Mode;
  initial?: Place;
  initialPanel?: Panel;
  workspace?: boolean;
  children: ReactNode;
}) {
  const { reader, notice } = usePreview(mode, initial, workspace, initialPanel);
  return (
    <ReaderContext value={reader}>
      <AudioWorkspace>{children}</AudioWorkspace>
      {reader.panel && <PreviewPanel panel={reader.panel} />}
      {notice && <output className="toast">{notice}</output>}
    </ReaderContext>
  );
}

export function List() {
  const { place, navigate } = useReader();
  return (
    <ArticleList
      current={place.item}
      select={(row) => navigate({ ...place, item: row.id, p: undefined })}
    />
  );
}

export function LibraryExample({ font = "normal" }: { font?: string }) {
  const { active, results, place, navigate, library } = useReader();
  const page = library.pages.find((row) => row.id === place.item);
  const appearance = useContext(Appearance);
  const [focus, setFocus] = useState(false);
  const index = results.findIndex((row) => row.id === active?.id);
  const step = (delta: number) => {
    const next = results[index + delta];
    if (next) {
      navigate({ ...place, item: next.id, p: undefined });
    }
  };
  const back = () => navigate({ ...place, item: undefined });
  return (
    <div
      className="workspace"
      data-font={font}
      data-focused={focus}
      data-open={Boolean(active || page)}
    >
      <Commands move={step} back={() => (focus ? setFocus(false) : back())} />
      <Shelf {...appearance} />
      <List />
      <main className="reader">
        {page && <WikiPage page={page} back={back} />}
        {active && (
          <Story
            key={active.id}
            article={active}
            latest={active.revision}
            prev={index > 0}
            next={index !== -1 && index < results.length - 1}
            step={step}
            focus={focus}
            toggleFocus={() => setFocus(!focus)}
            back={back}
            onLatest={() => navigate({ item: active.id })}
          />
        )}
        {!(page || active) && (
          <div className="blank">記事を選択してください。</div>
        )}
      </main>
    </div>
  );
}
