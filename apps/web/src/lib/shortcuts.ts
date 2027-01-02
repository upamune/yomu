import { labels } from "./view";

const modifier = /Mac|iPhone|iPad/u.test(globalThis.navigator?.platform ?? "")
  ? "⌘"
  : "Ctrl";
const jumps = {
  all: "G A",
  unread: "G U",
  picks: "G P",
  saved: "G S",
  archive: "G E",
  duplicates: "G D",
  stars: "G F",
};
export const shortcuts = {
  palette: `${modifier} K`,
  search: "/",
  keys: "?",
  next: "J",
  previous: "K",
  link: "L",
  finish: "E",
  save: "S",
  read: "M",
  star: "F",
  taste: "R",
  back: "Esc",
  original: "1",
  openOriginal: "O",
  bilingual: "2",
  translated: "3",
  viewMenu: "V",
  translate: "T",
  ask: "A",
  notes: "N",
  memos: "B",
  annotate: "H",
  research: "Q",
  ...jumps,
};
export type Shortcut = keyof typeof shortcuts;
export const commands: Record<Shortcut, string> = {
  palette: "コマンド",
  search: "検索",
  keys: "キーボード操作",
  next: "次の記事",
  previous: "前の記事",
  back: "閉じる・一覧へ戻る",
  link: "URL をあとで読むに追加",
  finish: "読み終えて次へ",
  save: "あとで読む",
  read: "既読にする",
  star: "スターを付ける",
  taste: "関心を調整",
  original: "原文で読む",
  openOriginal: "原文を開く",
  bilingual: "原文と日本語を並べる",
  translated: "日本語だけで読む",
  viewMenu: "翻訳と本文の表示",
  translate: "この段落だけ翻訳",
  ask: "この段落について AI に質問",
  archive: labels.archive,
  duplicates: labels.duplicates,
  annotate: "ハイライトを追加",
  notes: "ハイライト",
  memos: "記事のメモ",
  research: "ライブラリに質問",
  all: labels.all,
  unread: labels.unread,
  picks: labels.picks,
  saved: labels.saved,
  stars: labels.stars,
};
export const jumpNames = Object.keys(jumps) as (keyof typeof jumps)[];
export const groups: [string, Shortcut[]][] = [
  ["基本", ["palette", "search", "keys", "back"]],
  [
    "記事",
    ["next", "previous", "link", "finish", "save", "read", "star", "taste"],
  ],
  [
    "読む",
    [
      "original",
      "openOriginal",
      "bilingual",
      "translated",
      "viewMenu",
      "translate",
      "ask",
      "annotate",
      "notes",
      "memos",
      "research",
    ],
  ],
  ["移動", jumpNames],
];
export function withKey(label: string, name?: Shortcut) {
  return name ? `${label}（${shortcuts[name]}）` : label;
}
const byKey = new Map(
  Object.entries(shortcuts).map(([name, key]) => [key, name as Shortcut])
);
function ignored(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.altKey ||
    event.isComposing ||
    event.keyCode === 229 ||
    (event.target instanceof HTMLElement &&
      (event.target.isContentEditable ||
        event.target.closest("input,textarea,select,[role=textbox]")))
  );
}
function paletteKey(event: KeyboardEvent, key: string) {
  return !event.shiftKey && event.metaKey !== event.ctrlKey && key === "K"
    ? "palette"
    : undefined;
}
function lookup(event: KeyboardEvent, prefix: boolean) {
  const key = event.key.toUpperCase();
  if (event.metaKey || event.ctrlKey) {
    return paletteKey(event, key);
  }
  if (event.shiftKey && key !== "?") {
    return;
  }
  if (!prefix && key === "G") {
    return "prefix";
  }
  const combo = prefix ? `G ${key}` : key;
  return byKey.get(combo === "ESCAPE" ? "Esc" : combo);
}
export function matchKey(event: KeyboardEvent, prefix: boolean) {
  if (ignored(event)) {
    return;
  }
  const name = lookup(event, prefix);
  if (event.repeat && name !== "previous" && name !== "next") {
    return;
  }
  return name;
}
