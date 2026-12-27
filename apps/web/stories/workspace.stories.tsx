import type { Meta, StoryObj } from "@storybook/react-vite";

import { ExampleReader, LibraryExample } from "./examples";
import type { Mode } from "./examples";

function Workspace({
  mode,
  font,
  open,
}: {
  mode: Mode;
  font: string;
  open: boolean;
}) {
  return (
    <ExampleReader
      workspace
      key={mode + String(open)}
      mode={mode}
      initial={open ? { item: "a0" } : {}}
    >
      <LibraryExample font={font} />
    </ExampleReader>
  );
}

const meta = {
  title: "Screens/Workspace",
  component: Workspace,
  args: { mode: "demo", font: "normal", open: true },
  argTypes: {
    mode: {
      options: ["demo", "english", "worst", "one", "empty", "huge"],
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

export const Standard: Example = { name: "記事を読む" };
export const Largest: Example = {
  name: "文字サイズ最大",
  args: { font: "largest" },
};
export const Worst: Example = {
  name: "長文・絵文字・画像欠損",
  args: { mode: "worst" },
};
export const One: Example = { name: "1件", args: { mode: "one", open: false } };
export const Empty: Example = {
  name: "記事なし",
  args: { mode: "empty", open: false },
};
export const LargeList: Example = {
  name: "1,000件",
  args: { mode: "huge", open: false },
};
export const Bilingual: Example = {
  name: "英語の記事・対訳と質問",
  args: { mode: "english" },
};
