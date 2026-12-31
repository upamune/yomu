import type { Meta, StoryObj } from "@storybook/react-vite";

import { ExampleReader, LibraryExample } from "./examples";
import type { Mode } from "./examples";

function Workspace({
  mode,
  memos,
  font,
  article,
}: {
  memos?: boolean;
  mode: Mode;
  font: string;
  article: "a0" | "a1" | "list" | "later";
}) {
  const initial = article === "list" ? {} : { item: article };
  return (
    <ExampleReader
      workspace
      initialPanel={memos ? { kind: "memos" } : undefined}
      key={mode + article}
      mode={mode}
      initial={article === "later" ? { view: "saved", item: "a0" } : initial}
    >
      <LibraryExample font={font} />
    </ExampleReader>
  );
}

const meta = {
  title: "Screens/Workspace",
  component: Workspace,
  args: { mode: "demo", font: "normal", article: "a0" },
  argTypes: {
    article: { options: ["a0", "a1", "list", "later"], control: "select" },
    mode: {
      options: [
        "demo",
        "video",
        "podcast",
        "sections",
        "code",
        "english",
        "worst",
        "one",
        "empty",
        "huge",
      ],
      control: "select",
    },
    font: {
      options: ["small", "normal", "large", "largest"],
      control: "select",
    },
  },
} satisfies Meta<typeof Workspace>;
export default meta;
type Example = StoryObj<typeof meta>;

export const ArticleMemos: Example = {
  name: "記事のメモとハイライト",
  args: { mode: "video", memos: true },
};
export const Standard: Example = { name: "記事を読む" };
export const Listening: Example = {
  name: "音声プレーヤー・時刻付き書き起こし",
  args: { mode: "podcast" },
};
export const Video: Example = {
  name: "書き起こしと保存メモ",
  args: { mode: "video" },
};
export const Sections: Example = {
  name: "本文と見出し・対訳",
  args: { mode: "sections" },
};
export const Code: Example = {
  name: "コードブロック・折り返しとコピー",
  args: { mode: "code" },
};
export const Podcast: Example = {
  name: "ポッドキャスト・記事末尾の評価",
  args: { mode: "english", article: "a1" },
};
export const Later: Example = {
  name: "あとで読む・要点と質問",
  args: { mode: "english", article: "later" },
};
export const Largest: Example = {
  name: "文字サイズ最大",
  args: { font: "largest" },
};
export const Worst: Example = {
  name: "長文・絵文字・画像欠損",
  args: { mode: "worst" },
};
export const One: Example = {
  name: "1件",
  args: { mode: "one", article: "list" },
};
export const Empty: Example = {
  name: "記事なし",
  args: { mode: "empty", article: "list" },
};
export const LargeList: Example = {
  name: "1,000件",
  args: { mode: "huge", article: "list" },
};
export const Bilingual: Example = {
  name: "英語の記事・対訳と質問",
  args: { mode: "english" },
};

export const AISettings: Example = {
  name: "AI の設定",
  render: ({ mode, font }) => (
    <ExampleReader mode={mode} workspace initialPanel={{ kind: "aiSettings" }}>
      <LibraryExample font={font} />
    </ExampleReader>
  ),
};
