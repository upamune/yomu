import type {
  Article,
  Op,
  Snapshot,
  Source,
} from "../../../../packages/contracts/api";

export type * from "../../../../packages/contracts/api";
export interface LocalCopy {
  deviceId: string;
  snapshot?: Snapshot;
  pending: Op[];
  conflicts: Op[];
}

// Settings are supplied separately from the library sequence. A settings-only
// change still needs to be committed even if the cursor stays the same.
export function unchanged(current: Snapshot | undefined, delta: Snapshot) {
  return (
    !delta.reset &&
    current?.cursor === delta.cursor &&
    JSON.stringify(current.settings) === JSON.stringify(delta.settings)
  );
}

export function merge(
  current: Snapshot | undefined,
  delta: Snapshot
): Snapshot {
  if (!current || delta.reset) {
    return delta;
  }
  function combine<T extends { id: string }>(
    kind: string,
    prev: T[],
    next: T[]
  ) {
    if (!next.length && !delta.deleted.some((row) => row.kind === kind)) {
      return prev;
    }
    const map = new Map(prev.map((row) => [row.id, row]));
    for (const row of next) {
      map.set(row.id, row);
    }
    for (const deleted of delta.deleted) {
      if (deleted.kind === kind) {
        map.delete(deleted.id);
      }
    }
    return [...map.values()];
  }
  return {
    ...delta,
    articles: combine("articles", current.articles, delta.articles),
    sources: combine("sources", current.sources, delta.sources),
    issues: combine("issues", current.issues, delta.issues),
    deliveries: combine("deliveries", current.deliveries, delta.deliveries),
    messages: combine("messages", current.messages, delta.messages),
    proposals: combine("proposals", current.proposals, delta.proposals),
    pages: combine("pages", current.pages, delta.pages),
  };
}

export function folderNames(source?: Source) {
  return source
    ? [source.folder, ...(source.extraFolders ?? [])].filter(Boolean)
    : [];
}

function mergeSource(source: Source, { field, value }: Op) {
  switch (field) {
    case "folder": {
      const [folder = "", ...extraFolders] = Array.isArray(value)
        ? value
        : [String(value)];
      return { ...source, folder, extraFolders };
    }
    case "sourceMuted": {
      return { ...source, muted: Boolean(value) };
    }
    case "blocked": {
      return { ...source, blocked: Boolean(value) };
    }
    default: {
      return source;
    }
  }
}
function setFeedback(article: Article, value: Op["value"]): Article {
  if (value === "clear") {
    return { ...article, feedback: undefined };
  }
  return value === "more" || value === "less"
    ? { ...article, feedback: value }
    : article;
}
function setManual(article: Article, value: Op["value"]): Article {
  if (value === "inherit") {
    return { ...article, manual: value };
  }
  if (value === "star" || value === "highlight" || value === "off") {
    return { ...article, manual: value, level: value };
  }
  return article;
}
function isPosition(
  value: Op["value"]
): value is NonNullable<Article["position"]> {
  return (
    typeof value === "object" && !Array.isArray(value) && "offset" in value
  );
}
function mergeArticle(article: Article, operation: Op): Article {
  const { field, value } = operation;
  switch (field) {
    case "read":
    case "muted": {
      return { ...article, [field]: Boolean(value) };
    }
    case "position": {
      return isPosition(value) ? { ...article, position: value } : article;
    }
    case "tags": {
      return Array.isArray(value) ? { ...article, tags: value } : article;
    }
    case "feedback": {
      return setFeedback(article, value);
    }
    case "manual": {
      return setManual(article, value);
    }
    default: {
      return updateReading(article, operation);
    }
  }
}
// The queue overlays the authoritative snapshot. A reset never drops unsent edits.
export function optimistic(snapshot: Snapshot, pending: Op[]): Snapshot {
  if (!pending.length) {
    return snapshot;
  }
  const articles = new Map(snapshot.articles.map((row) => [row.id, row]));
  const sources = new Map(snapshot.sources.map((row) => [row.id, row]));
  for (const item of pending) {
    const article = articles.get(item.target);
    const source = sources.get(item.target);
    if (source) {
      sources.set(item.target, mergeSource(source, item));
    }
    if (article) {
      articles.set(item.target, mergeArticle(article, item));
    }
  }
  return {
    ...snapshot,
    articles: [...articles.values()],
    sources: [...sources.values()],
  };
}

export function op(
  item: Article | Source,
  field: Op["field"],
  value: Op["value"]
): Op {
  return {
    id: crypto.randomUUID(),
    target: item.id,
    field,
    value,
    base: "version" in item ? item.version : 0,
  };
}
export function safeUrl(url?: string) {
  if (!url) {
    return;
  }
  try {
    const parsed = new URL(url);
    if (
      ["https:", "http:"].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.href;
    }
  } catch {
    // Invalid URLs are omitted at the rendering boundary.
  }
}
export function normalize(text: string) {
  return text.normalize("NFKC").toLocaleLowerCase("ja-JP").trim();
}
export function articleMatcher(search: string) {
  const terms = normalize(search).split(/\s+/u);
  return (article: Article) => {
    const fields = normalize(
      [
        article.source,
        article.title,
        ...article.tags,
        ...article.paragraphs,
      ].join(" ")
    );
    return terms.every((term) => fields.includes(term));
  };
}
export function suggestions(articles: Article[], term: string) {
  const matches = articleMatcher(term);
  const found: Article[] = [];
  for (const article of articles) {
    if (matches(article)) {
      found.push(article);
      if (found.length === 8) {
        break;
      }
    }
  }
  return found;
}
export function title(value: string) {
  return value.trim() || "無題";
}
const dateFormats = new Map<string, Intl.DateTimeFormat>();
export function dateLabel(ms: number, short = false) {
  if (!ms || !Number.isFinite(new Date(ms).getTime())) {
    return "日時不明";
  }
  const today = new Date();
  const date = new Date(ms);
  const now = today.toDateString() === date.toDateString();
  const opts: Intl.DateTimeFormatOptions = {};
  if (!short || !now) {
    opts.month = "numeric";
    opts.day = "numeric";
  }
  if (date.getFullYear() !== today.getFullYear()) {
    opts.year = "numeric";
  }
  if (!short || now) {
    opts.hour = "2-digit";
    opts.minute = "2-digit";
  }
  const key = JSON.stringify(opts);
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("ja-JP", opts);
    dateFormats.set(key, format);
  }
  return format.format(date);
}

// An interrupted response can replay an edit that the server already applied.
// Never ask for a conflict decision when both copies contain the same value.
export function unresolved(snapshot: Snapshot | undefined, conflicts: Op[]) {
  if (!snapshot || !conflicts.length) {
    return conflicts;
  }
  const articles = new Map(snapshot.articles.map((item) => [item.id, item]));
  return conflicts.filter((row) => {
    const article = articles.get(row.target);
    if (!article) {
      return true;
    }
    if (row.field === "feedback") {
      return (article.feedback ?? "clear") !== row.value;
    }
    const current = Reflect.get(article, row.field);
    return JSON.stringify(current) !== JSON.stringify(row.value);
  });
}
function annotate(article: Article, value: Op["value"]): Article {
  const mark =
    typeof value === "object" && "quote" in value ? value : undefined;
  const highlights = (article.highlights ?? []).filter(
    (h) => h.id !== (mark?.id ?? value)
  );
  if (mark) {
    highlights.push(mark);
  }
  return { ...article, highlights };
}
function updateReading(article: Article, { field, value }: Op): Article {
  const at = article.reading?.at ?? article.published;
  switch (field) {
    case "saved": {
      return {
        ...article,
        saved: Boolean(value),
        reading: value
          ? {
              ...article.reading,
              at,
              archivedAt: undefined,
            }
          : undefined,
      };
    }
    case "archive": {
      return {
        ...article,
        saved: false,
        read: true,
        reading: {
          at,
          ...article.reading,
          archivedAt: at,
          revision: article.revision,
        },
      };
    }
    case "annotation": {
      return annotate(article, value);
    }
    default: {
      return article;
    }
  }
}

export function commitPage(
  current: LocalCopy,
  delta: Snapshot,
  sent: Set<string>,
  conflicts: Op[]
): LocalCopy {
  const fresh = (current.snapshot?.cursor ?? 0) <= delta.cursor || delta.reset;
  const snapshot = fresh ? merge(current.snapshot, delta) : current.snapshot;
  // Keep the original operation IDs until the final page is committed.
  if (delta.more) {
    return { ...current, snapshot };
  }
  const pending = current.pending.filter((row) => !sent.has(row.id));
  const combined = new Map(current.conflicts.map((row) => [row.id, row]));
  for (const row of conflicts) {
    combined.set(row.id, row);
  }
  return {
    ...current,
    snapshot,
    pending,
    conflicts: unresolved(snapshot, [...combined.values()]),
  };
}
