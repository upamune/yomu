import {
  detectPlatform,
  formatForDisplay,
  useHotkey,
} from "@tanstack/react-hotkeys";
import type { RegisterableHotkey } from "@tanstack/react-hotkeys";
import { useRef } from "react";

import { labels } from "./view";

const jumps = {
  all: ["G", "A"],
  unread: ["G", "U"],
  picks: ["G", "P"],
  saved: ["G", "S"],
  archive: ["G", "E"],
  duplicates: ["G", "D"],
  stars: ["G", "F"],
} as const;
export const shortcuts = {
  palette: {
    default: "Mod+K",
    alternates: [{ default: "Meta+K", mac: "Control+K" }],
  },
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
  back: "Escape",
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
} as const satisfies Record<string, RegisterableHotkey>;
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
const platform = detectPlatform();
export function keyLabel(name: Shortcut) {
  return formatForDisplay(shortcuts[name], { platform, separatorToken: " " });
}
export function withKey(label: string, name?: Shortcut) {
  return name ? `${label}（${keyLabel(name)}）` : label;
}

export function useSubmitHotkey() {
  const input = useRef<HTMLTextAreaElement>(null);
  useHotkey(
    { default: "Control+Enter", alternates: ["Meta+Enter"] },
    () => input.current?.form?.requestSubmit(),
    { target: input, requireReset: true, ignoreDefaultPrevented: true }
  );
  return input;
}
