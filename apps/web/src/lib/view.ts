import { createContext, useContext, useMemo, useState } from "react";

import { articleMatcher, folderNames } from "./library";
import type {
  Article,
  Highlight,
  Citation,
  Proposal,
  Snapshot,
  Source,
  ArticleOp,
} from "./library";
import { displayAt } from "./place";
import type { Place } from "./place";

export type { Place } from "./place";
export type Panel =
  | { kind: "aiSettings"; section?: "later" | "rss" }
  | { kind: "memos"; filter?: "memos" | "highlights" }
  | { kind: "annotation"; article: Article; mark: Highlight }
  | { kind: "add"; source?: Source; later?: boolean; from?: Article }
  | { kind: "source"; source: Source }
  | { kind: "taste" | "article"; article: Article }
  | { kind: "proposal"; proposal: Proposal }
  | {
      kind: "chat";
      agent?: boolean;
      article?: Article;
      selection?: string;
      translated?: boolean;
      paragraph?: number;
      thread?: string;
      suggestion?: string;
    }
  | {
      kind:
        | "notes"
        | "research"
        | "settings"
        | "delivery"
        | "devices"
        | "evaluation"
        | "keys"
        | "palette"
        | "conflicts"
        | "menu"
        | "search"
        | "batch"
        | "issues"
        | "threads"
        | "review";
    };
export type ReadingTools = Record<
  | "retryImages"
  | "resetTranslation"
  | "original"
  | "bilingual"
  | "translated"
  | "viewMenu"
  | "translate"
  | "ask"
  | "annotate",
  () => void
>;
export interface Reader {
  preview?: boolean;
  memoDrafts?: Map<string, string>;
  tools?: React.RefObject<ReadingTools | null>;
  library: Snapshot;
  mediaUrl: (target: string, original: string) => string | undefined;
  sourcesById: Map<string, { source: Source; index: number }>;
  articlesById: Map<string, Article>;
  place: Place;
  panel?: Panel;
  results: Article[];
  active?: Article;
  navigate: (place: Place, replace?: boolean) => void;
  open: (panel?: Panel) => void;
  visit: (citation: Citation) => void;
  notify: (text: string) => void;
  deviceId: string;
  conflicts: ArticleOp[];
}
export const ReaderContext = createContext<Reader | null>(null);
export function useReader() {
  const reader = useContext(ReaderContext);
  if (!reader) {
    throw new Error("Reader context missing");
  }
  return reader;
}
export const labels: Record<string, string> = {
  all: "すべての記事",
  unread: "未読",
  picks: "ピックアップ",
  stars: "スター",
  saved: "あとで読む",
  podcasts: "ポッドキャスト",
  archive: "読了",
  duplicates: "重複記事",
  search: "検索結果",
  muted: "ミュート",
};
function searchLabel(q?: string) {
  return q || labels.search;
}
function defaultName(view: string) {
  return Object.hasOwn(labels, view) ? labels[view] : labels.all;
}
export const briefingTitle = "朝のブリーフィング";
function issueTitle(issue?: Snapshot["issues"][number]) {
  return issue?.title || briefingTitle;
}
export function viewTitle(
  library: Snapshot,
  { view = "all", filter, q }: Place
) {
  if (view === "search") {
    return searchLabel(q);
  }
  if (view === "source") {
    return (
      library.sources.find((source) => source.id === filter)?.title || "購読元"
    );
  }
  if (view === "issue") {
    const issue = library.issues.find((row) => row.id === filter);
    return issueTitle(issue);
  }

  if (["folder", "tag"].includes(view)) {
    return filter ?? "";
  }
  return defaultName(view);
}
export function articlesIn(
  library: Snapshot,
  { view = "all", filter, q }: Place,
  retained?: ReadonlySet<string>
) {
  const bySource = new Map(
    library.sources.map((source) => [source.id, source])
  );
  if (view === "issue") {
    const byId = new Map(
      library.articles.map((article) => [article.id, article])
    );
    return (
      library.issues
        .find((issue) => issue.id === filter)
        ?.items.flatMap(({ articleId }) => {
          const row = byId.get(articleId);
          return row ? [row] : [];
        }) ?? []
    );
  }
  const muted = (row: Article) =>
    row.muted || bySource.get(row.sourceId)?.muted === true;
  const filters: Record<string, (row: Article) => boolean> = {
    all: (row) => !row.duplicateOf,
    archive: (row) => row.reading?.archivedAt !== undefined,
    duplicates: (row) => Boolean(row.duplicateOf),
    search: articleMatcher(q ?? ""),
    source: (row) => row.sourceId === filter,
    folder: (row) =>
      folderNames(bySource.get(row.sourceId)).includes(filter ?? ""),
    tag: (row) => row.tags.includes(filter ?? ""),
    muted,
    unread: (row) =>
      !muted(row) &&
      !row.duplicateOf &&
      (!row.read || retained?.has(row.id) === true),
    picks: (row) => row.level !== "off" && !muted(row) && !row.duplicateOf,
    stars: (row) => row.level === "star",
    saved: (row) => row.saved,
    podcasts: (row) => Boolean(row.episode),
  };
  const include = Object.hasOwn(filters, view) ? filters[view] : () => true;
  const order = (a: Article) => {
    if (view === "archive") {
      return a.reading?.archivedAt ?? 0;
    }
    if (view === "saved") {
      return a.reading?.at ?? a.published;
    }
    return a.published;
  };
  return library.articles
    .filter(include)
    .toSorted((a, b) => order(b) - order(a));
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

export function useViewArticles(library: Snapshot, place: Place) {
  const { view, filter, q } = place;
  const [retained, setRetained] = useState<ReadonlySet<string>>(EMPTY_IDS);
  const results = useMemo(
    () =>
      articlesIn(
        library,
        { view, filter, q },
        view === "unread" ? retained : undefined
      ),
    [library, view, filter, q, retained]
  );
  if (view !== "unread") {
    if (retained.size > 0) {
      setRetained(EMPTY_IDS);
    }
    return results;
  }
  if (results.some((row) => !retained.has(row.id))) {
    const ids = new Set(retained);
    for (const row of results) {
      ids.add(row.id);
    }
    setRetained(ids);
  }
  return results;
}
export function citationFor(article: Article, index = 0): Citation {
  return {
    articleId: article.id,
    revision: article.revision,
    paragraph: index,
    quote: article.paragraphs[index]?.slice(0, 240) ?? "",
  };
}

export function useLibraryIndex(library: Snapshot) {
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
  return { sourcesById, articlesById };
}

export function useDisclosure(
  article: Article,
  key: "summary" | "chapters" | "description" | "clips"
) {
  const { place, navigate } = useReader();
  const open = place[key] === "1";
  return {
    open,
    onToggle(event: React.ToggleEvent<HTMLDetailsElement>) {
      const visible = event.currentTarget.open;
      if (open !== visible) {
        navigate(
          displayAt(place, article, { [key]: visible ? "1" : undefined }),
          true
        );
      }
    },
  };
}
