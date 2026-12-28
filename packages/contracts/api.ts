// UTF-8 JSON. IDs opaque strings. All dates Unix milliseconds. Missing optional fields omitted.
// POST /v1/pair {code:string,name:string} => {token:string,deviceId:string}
// Native clients send Authorization: Bearer <token>. Browser pairs with {web:true,code,name} instead,
// gets HttpOnly cookie, must send X-Yomu: 1 and same-origin Origin on writes. Errors {error:string}.
// GET /v1/changes?after=0 => Snapshot. Positive cursor returns same arrays containing only updates
// (settings always full), deleted=[{kind:'articles'|...,id}]. Merge by id. reset:true replaces.
// When more is true, request the next page using this cursor before acknowledging local edits.
// POST /v1/operations {operations:Op[]} => {conflicts:Op[]}. GET changes after sending.
// GET /v1/articles/:id?revision=1 => Article. GET /v1/search?q=... => {articles:Article[]}
// POST /v1/logout {}. GET /v1/opml, POST /v1/opml {xml:string}. GET /v1/export => {files:Record<string,string>}
// POST /v1/discover {url,render?:boolean} => {feeds:{url,title}[],links:{url,title}[]}
// POST /v1/later {url} => Article. Save a public page without subscribing.
// POST /v1/subscribe {url,folder?:string,render?:boolean,examples?:string[],sourceId?:string} => Source; examples are two link URLs; sourceId repairs.
// POST /v1/translate {provider,articleId,revision,start?:number,single?:boolean} => Translation (paragraph numbers are zero-based)
// POST /v1/evidence {question} => {citations:Citation[]} for local review before sending.
// POST /v1/chat {evidence?:Citation[],provider:string,question:string,thread?:string,articleIds:string[],selection?:string,paragraph?:number,revision?:number,pageId?:string,issueId?:string} => Message (assistant)
// POST /v1/wiki {title,markdown,base:number,citations:Citation[],pageId?:string} => Proposal
// POST /v1/approve {id:string,accept:boolean} or /v1/undo {pageId:string,base:number} => {}
// PUT /v1/settings partial Settings and optional one-shot prepareUnread with rss => Settings; POST /v1/history/clear {} or {articleId}
// GET /v1/devices => {devices:{id,name}[]}; POST /v1/code {} => {code}; POST /v1/revoke {id}
// POST /v1/refresh {id} fetch source. POST /v1/retry {id} explicitly retry held delivery.
// POST /v1/rss {query?:string,issues?:boolean} => {path:string} secret relative URL, tied to device
export interface ReadingBrief {
  model?: string;
  provider: string;
  status: "queued" | "running" | "ready" | "failed";
  summary?: string;
  questions?: string[];
  topics?: string[];
}
export interface Translation {
  start: number;
  paragraphs: string[];
  next?: number;
}
export type Level = "star" | "highlight" | "off";
// start counts UTF-16 code units within the original paragraph, on the cited revision.
export interface Highlight {
  id: string;
  revision: number;
  paragraph: number;
  start: number;
  quote: string;
  note: string;
  tags: string[];
}
export interface Article {
  highlights?: Highlight[];
  duplicateOf?: string;
  content?: "partial" | "queued" | "fetching" | "full" | "excerpt";
  id: string;
  sourceId: string;
  storyId?: string;
  source: string;
  title: string;
  url: string;
  image?: string;
  attachments?: string[];
  author?: string;
  published: number;
  position?: { revision: number; paragraph: number; offset: number };
  paragraphs: string[];
  revision: number;
  tags: string[];
  read: boolean;
  saved: boolean;
  reading?: {
    at: number;
    archivedAt?: number;
    revision?: number;
    score?: number; // Only present for automatically saved articles.
    brief?: ReadingBrief;
  };
  rss?: ReadingBrief & {
    // The main route produced the cached translation. A separate route may have summarized the article.
    summaryProvider?: string;
    summaryModel?: string;
    translation?: string[];
    job?: string;
  };
  muted: boolean;
  level: Level;
  manual: Level | "inherit";
  feedback?: "more" | "less";
  score: number;
  reason: string;
  version: number;
}
export interface Source {
  single?: boolean;
  id: string;
  title: string;
  url: string;
  folder: string;
  extraFolders?: string[];
  muted: boolean;
  blocked: boolean;
  status: string;
  render: boolean;
  icon?: string;
}
export interface Citation {
  articleId: string;
  revision: number;
  paragraph: number;
  quote: string;
} // zero based
export interface Page {
  id: string;
  title: string;
  markdown: string;
  version: number;
  citations: Citation[];
  backlinks: string[];
}
export interface Proposal {
  id: string;
  kind: string;
  title: string;
  before: string;
  after: string;
  warnings: string[];
  citations: Citation[];
}
export interface Message {
  model?: string;
  pending?: boolean;
  id: string;
  thread: string;
  provider: string;
  role: string;
  text: string;
  citations: Citation[];
  at: number;
}
export interface Issue {
  id: string;
  title: string;
  at: number;
  summary: string;
  items: { articleId: string; revision: number; title: string }[];
}
export interface Delivery {
  id: string;
  channel: string;
  status: string;
  at: number;
  title: string;
}
export interface Route {
  enabled: boolean;
  mode: "instant" | "edition";
  filter: "stars" | "picks" | "all";
}
export type AIUse =
  | "selection"
  | "rssSummary"
  | "rssTranslation"
  | "laterSummary"
  | "edition"
  | "translation"
  | "article"
  | "library"
  | "wiki";
export interface AIProfile {
  id: string;
  name: string;
  provider: string;
  model: string;
}
export interface AIConfig {
  revision: number;
  profiles: AIProfile[];
  assignments: Partial<Record<AIUse, string>>;
}
export interface Settings {
  ai?: AIConfig;
  rss?: { provider: string; feeds: string[]; folders: string[] };
  later?: { minimum: 0 | 55 | 80; provider: string };
  days: number;
  enabled: boolean;
  searches: string[];
  times: string[];
  weekdays: number[];
  zone: string; // 0 Sunday, HH:mm
  email: Route;
  webhook: Route;
  providers: string[]; // provider ids available for chat
}
export interface Snapshot {
  cursor: number;
  more?: boolean;
  reset: boolean;
  deleted: { kind: string; id: string }[];
  settings: Settings;
  articles: Article[];
  sources: Source[];
  pages: Page[];
  proposals: Proposal[];
  messages: Message[];
  issues: Issue[];
  deliveries: Delivery[];
}
export interface Op {
  id: string;
  target: string;
  field:
    | "read"
    | "saved"
    | "archive"
    | "annotation"
    | "manual"
    | "feedback"
    | "tags"
    | "muted"
    | "folder"
    | "sourceMuted"
    | "blocked"
    | "unsubscribe"
    | "position";
  value:
    | Highlight
    | boolean
    | string
    | string[]
    | { revision: number; paragraph: number; offset: number };
  base: number;
} // new UUID for id; target article id, base article.version. feedback more|less|clear. folder accepts one path or an ordered array of paths. folder,sourceMuted,blocked,unsubscribe target source id, base 0.
// Ops <=500, chat <=50 articles. settings.providers is the enabled subset of 'ollama-cloud','fireworks','chatgpt','claude','gemini','ollama','mock'.
// Web pair returns {deviceId}. QR contains code only. Export includes wiki/topics/<title>.md, index.md, log.md, raw/<article>/<revision>.md.
// Delivery.status queued|sending|accepted|held|failed; retry only held/failed.
// GET /v1/sample => {id,title,source} (blind evaluation), POST /v1/rate {id,wanted:boolean} => {}. GET /v1/metrics => {weeks:{week:string,count:number,precision:number,miss:number,lift:number}[]}
