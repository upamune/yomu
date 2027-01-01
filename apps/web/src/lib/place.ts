import type { Article } from "./library";
import type { Panel } from "./view";

export const modes = ["original", "bilingual", "translated"] as const;
export type Mode = (typeof modes)[number];
type Translation = Mode | `paragraph-${number}`;
const panels = [
  "memos",
  "notes",
  "research",
  "settings",
  "aiSettings",
  "issues",
  "delivery",
  "devices",
  "evaluation",
  "threads",
  "review",
  "add",
  "agent",
  "chat",
  "ask",
  "article",
  "taste",
] as const;
type Sheet = (typeof panels)[number];

interface Display {
  translation?: Translation;
  focus?: "1";
  summary?: "1";
  chapters?: "1";
  description?: "1";
  clips?: "1";
}
export interface Place extends Display {
  view?: string;
  filter?: string;
  q?: string;
  item?: string;
  revision?: string;
  p?: string;
  mark?: string;
  data?: string;
  panel?: Sheet;
  tab?: "memos" | "highlights" | "rss" | "later";
  thread?: string;
}

function validText(value: unknown) {
  return typeof value === "string" && value.length <= 2048 ? value : undefined;
}
function translation(value: unknown): Translation | undefined {
  if (
    typeof value === "string" &&
    /^paragraph-(?:0|[1-9]\d{0,5})$/u.test(value)
  ) {
    return `paragraph-${Number(value.slice("paragraph-".length))}`;
  }
  return modes.find((mode) => mode === value);
}
function panelTab(panel: Sheet | undefined, tab: unknown) {
  if (panel === "memos" && (tab === "memos" || tab === "highlights")) {
    return tab;
  }
  if (panel === "aiSettings" && tab === "rss") {
    return tab;
  }
  if ((panel === "aiSettings" || panel === "add") && tab === "later") {
    return tab;
  }
}
function isChat(panel?: Sheet) {
  return panel === "chat" || panel === "agent" || panel === "ask";
}
export function readPlace(search: Record<string, unknown>): Place {
  const result: Place = {};
  for (const key of [
    "view",
    "filter",
    "q",
    "item",
    "revision",
    "p",
    "mark",
    "data",
  ] as const) {
    result[key] = validText(search[key]);
  }
  for (const key of [
    "focus",
    "summary",
    "chapters",
    "description",
    "clips",
  ] as const) {
    result[key] = search[key] === "1" ? "1" : undefined;
  }
  // TanStack merges validated keys with the incoming search. Clear invalid
  // values explicitly so a mode cannot target an implicit first result.
  result.translation = result.item
    ? translation(search.translation)
    : undefined;
  result.panel = panels.find((name) => name === search.panel);
  result.tab = panelTab(result.panel, search.tab);
  result.thread = isChat(result.panel) ? validText(search.thread) : undefined;
  return result;
}

export function withoutPanel(place: Place): Place {
  return { ...place, panel: undefined, tab: undefined, thread: undefined };
}
export function displayAt(
  place: Place,
  article: Article,
  patch: Display
): Place {
  // The first article in a wide layout may be implicit and change on the next sync.
  return { ...place, item: article.id, ...patch };
}

function articlePanel(
  panel: "ask" | "article" | "taste" | "memos",
  active: Article,
  { thread, tab }: Place
): Panel {
  if (panel === "ask") {
    return { kind: "chat", article: active, thread };
  }
  if (panel === "memos") {
    return {
      kind: panel,
      filter: tab === "memos" || tab === "highlights" ? tab : undefined,
    };
  }
  return { kind: panel, article: active };
}

function globalPanel(
  panel: Exclude<Sheet, "ask" | "article" | "taste" | "memos">,
  { tab, thread }: Place
): Panel {
  if (panel === "add") {
    return { kind: panel, later: tab === "later" };
  }
  if (panel === "aiSettings") {
    return {
      kind: panel,
      section: tab === "rss" || tab === "later" ? tab : undefined,
    };
  }
  if (panel === "chat" || panel === "agent") {
    return { kind: "chat", agent: panel === "agent", thread };
  }
  return { kind: panel };
}

export function panelAt(place: Place, active?: Article): Panel | undefined {
  const { panel } = place;
  if (!panel) {
    return;
  }
  if (
    panel === "ask" ||
    panel === "memos" ||
    panel === "article" ||
    panel === "taste"
  ) {
    return active && articlePanel(panel, active, place);
  }
  return globalPanel(panel, place);
}

function chatPlace(
  base: Place,
  next: Extract<Panel, { kind: "chat" }>
): Place | undefined {
  if (next.selection || next.suggestion) {
    return;
  }
  const global = next.agent ? "agent" : "chat";
  return {
    ...base,
    item: next.article?.id ?? base.item,
    panel: next.article ? "ask" : global,
    thread: next.thread,
  };
}

function panelLink(
  next: Panel,
  active?: Article
): Pick<Place, "panel" | "item" | "tab"> | undefined {
  switch (next.kind) {
    case "add": {
      return { panel: next.kind, tab: next.later ? "later" : undefined };
    }
    case "aiSettings": {
      return { panel: next.kind, tab: next.section };
    }
    case "memos": {
      return { item: active?.id, panel: next.kind, tab: next.filter };
    }
    case "article":
    case "taste": {
      return { item: next.article.id, panel: next.kind };
    }
    default: {
      const panel = panels.find((name) => name === next.kind);
      return panel && { panel };
    }
  }
}

// Only encode reproducible screens. Never serialize selections, prompts or form values.
export function withPanel(
  place: Place,
  next: Panel,
  active?: Article
): Place | undefined {
  const base = withoutPanel(place);
  if (next.kind === "chat") {
    return chatPlace(base, next);
  }
  if (next.kind === "add" && (next.from || next.source)) {
    return;
  }
  const link = panelLink(next, active);
  return link && { ...base, ...link };
}
