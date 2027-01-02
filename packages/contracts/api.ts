// UTF-8 JSON. IDs opaque strings. All dates Unix milliseconds. Missing optional fields omitted.
// POST /v1/pair {code:string,name:string} => {token:string,deviceId:string}
// Native clients send Authorization: Bearer <token>. Browser pairs with {web:true,code,name} instead,
// gets HttpOnly cookie, must send X-Yomu: 1 and same-origin Origin on writes. Errors {error:string}.
// GET /v1/changes?after=0 => Snapshot. Positive cursor returns same arrays containing only updates
// (settings always full), deleted=[{kind:'articles'|...,id}]. Merge by id. reset:true replaces.
// When more is true, request the next page using this cursor before acknowledging local edits.
// POST /v1/operations {operations:Op[]} => {conflicts:ArticleOp[]}. GET changes after sending.
// GET /v1/articles/:id?revision=1 => Article. GET /v1/search?q=... => {articles:Article[]}
// POST /v1/logout {}. GET /v1/opml, POST /v1/opml {xml:string}.
// POST /v1/discover {url,render?:boolean,fromArticleId?:string} => {feeds:{url,title}[],links:{url,title}[]}
// POST /v1/article-refresh {id,revision,action:"expand"|"extract"|"generate"|"summary"|"transcribe"} => Article.
// Refresh the public body, regenerate configured AI, or regenerate only the summary without changing translations.
// POST /v1/later {url,saveNote?} => Article. Save a public page without subscribing.
// POST /v1/subscribe {url,folder?:string,render?:boolean,examples?:string[],sourceId?:string,fromArticleId?:string} => Source; sourceId repairs, fromArticleId joins a single saved page to the selected feed.
// POST /v1/translate {provider,articleId,revision,start?:number,single?:boolean,limit?:number} => Translation (zero-based start, limit 1–80 paragraphs)
// POST /v1/evidence {question} => {citations:Citation[]} for local review before sending.
// web defaults to true. False disables automatic web search and page reading for that message.
// POST /v1/agent {provider:string,question:string,thread?:string,web?:boolean} => Message (web turns are read-only)
// POST /v1/chat {web?:boolean,evidence?:Citation[],provider:string,question:string,thread?:string,articleIds:string[],selection?:string,translated?:boolean,paragraph?:number,revision?:number,issueId?:string} => Message (assistant)
// POST /v1/approve {id:string,accept:boolean} => {}
// PUT /v1/settings partial Settings and optional one-shot prepareUnread with rss => Settings; POST /v1/history/clear {} or {articleId}
// PUT /v1/vamp {baseUrl:string,apiKey:string} or {disconnect:true} => Settings. The key is write-only.
// GET /v1/devices => {devices:{id,name}[]}; POST /v1/code {} => {code}; POST /v1/revoke {id}
// POST /v1/refresh {id} fetch source. POST /v1/retry {id} explicitly retry held delivery.
// POST /v1/rss {query?:string,issues?:boolean} => {path:string} secret relative URL, tied to device
export interface FeedDiscovery {
  feeds: { title: string; url: string; headlines: string[] }[];
  links: { title: string; url: string }[];
}
export interface ReadingBrief {
  model?: string;
  provider: string;
  status: "queued" | "running" | "ready" | "failed";
  summary?: string;
  questions?: string[];
  topics?: string[];
  chapters?: Episode["chapters"];
  guests?: string[];
  books?: string[];
}
// POST /v1/translation-jobs starts one durable translation or reads its next
// completed paragraphs. "after" counts delivered paragraphs in this job.
export interface TranslationProgress {
  id: string;
  status: "queued" | "running" | "paused" | "failed" | "ready";
  start: number;
  paragraphs: string[];
  done: number;
  total: number;
}
export interface Translation {
  start: number;
  paragraphs: string[];
  next?: number;
}
export type Level = "star" | "highlight" | "off";
// UTF-16 offsets refer to the saved translation if present, otherwise to the
// original paragraph. Only the article revision and paragraph identify a source.
export interface Highlight {
  createdAt?: number;
  seconds?: number;
  translation?: string;
  id: string;
  revision: number;
  paragraph: number;
  start: number;
  quote: string;
  note: string;
  tags: string[];
}
// UTF-16 offsets, exclusive end. Palette ids follow packages/design/syntax.json.
export type SyntaxSpan = [start: number, end: number, tone: number];
// Inserts sit between paragraphs. They never change translation, citation
// or highlight indices. before === paragraphs.length means after the text.
export type ArticleInsert = { before: number; label: string } & (
  | { kind: "photo"; url: string; caption: string }
  | { kind: "transcript" | "details"; lines: string[] }
);
export interface Episode {
  audio: string;
  duration?: number;
  transcriptUrl?: string;
  chaptersUrl?: string;
  // UTF-16 offsets by note paragraph. Once transcribed, description is one string at index 0.
  noteLinks?: Record<
    string,
    { start: number; end: number; seconds?: number }[]
  >;
  chapters?: { start: number; title: string }[];
  language?: string;
  starts?: number[];
  generated?: boolean;
  description?: string;
}
export interface Memo {
  id: string;
  text: string;
  kind: "saved" | "note" | "ai";
  createdAt: number;
}
export interface Article {
  episode?: Episode;
  played?: number;
  speech?: "queued" | "running" | "failed";
  speechSeconds?: number;
  // Private, never part of the fetched text or prompts.
  memos?: Memo[];
  // The quote body remains an addressable paragraph in both languages.
  // id is a numeric X status or a stable Bluesky DID/post/key.
  quotedPost?: { paragraph: number; name: string; handle: string; id?: string };
  video?: { starts: number[]; language: string; automatic: boolean };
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
  inserts?: ArticleInsert[];
  // Zero-based paragraph index to source language. An empty label is untyped code.
  codeBlocks?: Record<string, string>;
  // Source heading rank, keyed by the same paragraph index as translation and highlights.
  headings?: Record<string, 1 | 2 | 3 | 4 | 5 | 6>;
  syntax?: Record<string, SyntaxSpan[]>;
  revision: number;
  tags: string[];
  read: boolean;
  saved: boolean;
  reading?: {
    at: number;
    parallel?: true;
    archivedAt?: number;
    revision?: number;
    score?: number; // Only present for automatically saved articles.
    brief?: ReadingBrief;
  };
  rss?: ReadingBrief & {
    // The main route produced the cached translation. A separate route may have summarized the article.
    reasoning?: Reasoning;
    // Only set during a manual summary job. The translation and its route stay intact.
    summaryOnly?: "laterSummary" | "rssSummary";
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
export interface Proposal {
  id: string;
  kind: string;
  title: string;
  before: string;
  after: string;
  warnings: string[];
  citations: Citation[];
}
export interface AgentTurn {
  state:
    | "request"
    | "answer"
    | "review"
    | "applied"
    | "declined"
    | "failed"
    | "running";
  details: string[];
  expires?: number;
  items?: string[];
}
export interface WebSource {
  url: string;
  title: string;
}
export interface WebResearch {
  query?: string;
  sources: WebSource[];
}
export interface Message {
  web?: WebResearch;
  agent?: AgentTurn;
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
export const BRIEFING_TITLE = "朝のブリーフィング";
export type IssueTopicKind = "lead" | "interest" | "update" | "discover";
export interface IssueTopic {
  kind: IssueTopicKind;
  title: string;
  summary: string;
  articleIds: string[];
}
export interface Issue {
  id: string;
  title: string;
  at: number;
  summary: string;
  generated: boolean;
  topics: IssueTopic[];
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
  | "default"
  | "selection"
  | "rssSummary"
  | "rssTranslation"
  | "laterSummary"
  | "edition"
  | "translation"
  | "article"
  | "library";
export type Reasoning = "none" | "low" | "high" | "max";
export interface AIProfile {
  reasoning?: Reasoning;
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
  vampBaseUrl?: string; // connection endpoint only, never the key
  reasoningLevels?: Record<string, Reasoning[]>;
  models?: Record<string, string[]>; // suggestions only, never persisted by the host
}
export interface Snapshot {
  cursor: number;
  more?: boolean;
  reset: boolean;
  deleted: { kind: string; id: string }[];
  settings: Settings;
  articles: Article[];
  sources: Source[];
  proposals: Proposal[];
  messages: Message[];
  issues: Issue[];
  deliveries: Delivery[];
}
// Each operation gets a new UUID. Article edits use the article version as base.
// Source edits use base 0. Folder membership is an ordered list, [] clears it.
// See operations.ts for the validated field and value pairs.
// Ops <=500, chat <=50 articles. settings.providers is the enabled subset of 'ollama-cloud','fireworks','vamp','chatgpt','claude','gemini','ollama','mock'.
// Web pair returns {deviceId}. QR contains code only.
// Delivery.status queued|sending|accepted|held|failed; retry only held/failed.
// GET /v1/sample => {id,title,source} (blind evaluation), POST /v1/rate {id,wanted:boolean} => {}. GET /v1/metrics => {weeks:{week:string,count:number,precision:number,miss:number,lift:number}[]}

// POST /v1/reading and /v1/reading/article use read-only MCP credentials.
// Merge changes by (articleId, mark.id). A deletion never carries the old text.
export interface ReadingSource {
  articleId: string;
  revision: number;
  title: string;
  url: string;
}
export type ReadingItem =
  | (ReadingSource & {
      kind: "article";
      saved: boolean;
      starred: boolean;
      read: boolean;
      tags: string[];
    })
  | (ReadingSource & { kind: "highlight"; mark: Highlight; original: string })
  | { kind: "deleted"; articleId: string; markId: string }
  | { kind: "message"; message: Message };
export interface ReadingPage {
  cursor: string;
  more: boolean;
  items: ReadingItem[];
}
