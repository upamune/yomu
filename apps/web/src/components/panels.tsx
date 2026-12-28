import { useReader } from "../lib/view";
import type { Panel } from "../lib/view";
import { ArticleActions, Batch, Conflicts, Search, Taste } from "./actions";
import { AISettings } from "./ai-settings";
import { Chat, Threads } from "./chat";
import { Sheet } from "./common";
import { Delivery, Issues } from "./delivery";
import { LaterSettings } from "./later";
import { Annotation, Notes, Research } from "./notebook";
import { RssSettings } from "./rss-settings";
import { Devices, Evaluation, Settings } from "./settings";
import { Shelf } from "./shelf";
import { Discover, SourceSettings } from "./subscriptions";
import { Editor, Review } from "./wiki";

const simple: Partial<Record<Panel["kind"], () => React.JSX.Element>> = {
  notes: Notes,
  research: Research,
  automation: LaterSettings,
  aiSettings: AISettings,
  rssAI: RssSettings,
  review: Proposals,
  settings: Settings,
  delivery: Delivery,
  issues: Issues,
  devices: Devices,
  evaluation: Evaluation,
  threads: Threads,
  search: Search,
  batch: Batch,
  conflicts: Conflicts,
};
export function Panels({
  panel,
  dark,
  toggle,
}: {
  panel: Panel;
  dark: boolean;
  toggle: () => void;
}) {
  const View = simple[panel.kind];
  if (View) {
    return <View />;
  }
  if (panel.kind === "annotation") {
    return <Annotation {...panel} />;
  }
  return <DetailPanel {...{ panel, dark, toggle }} />;
}
function DetailPanel({ panel, dark, toggle }: Parameters<typeof Panels>[0]) {
  switch (panel.kind) {
    case "menu": {
      return (
        <Sheet title="メニュー">
          <Shelf dark={dark} toggle={toggle} />
        </Sheet>
      );
    }
    case "wiki": {
      return <Editor {...panel} />;
    }
    case "proposal": {
      return <Review proposal={panel.proposal} />;
    }
    case "chat": {
      return <Chat panel={panel} />;
    }
    case "add": {
      return <Discover source={panel.source} later={panel.later} />;
    }
    case "source": {
      return <SourceSettings source={panel.source} />;
    }
    case "taste": {
      return <Taste article={panel.article} />;
    }
    case "article": {
      return <ArticleActions article={panel.article} />;
    }
    default: {
      return null;
    }
  }
}

function Proposals() {
  const { open, library } = useReader();
  return (
    <Sheet title="承認待ち">
      {library.proposals.map((row) => (
        <button
          type="button"
          className="row"
          key={row.id}
          onClick={() => open({ kind: "proposal", proposal: row })}
        >
          {row.title}
        </button>
      ))}
    </Sheet>
  );
}
