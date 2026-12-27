import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { Blank } from "../src/components/common";
import { Action } from "../src/components/ui/controls";

const meta = {
  title: "Feedback/Blank",
  component: Blank,
  args: { title: "未読はありません" },
  parameters: { layout: "centered" },
} satisfies Meta<typeof Blank>;
export default meta;
type Example = StoryObj<typeof meta>;
export const AllRead: Example = { name: "すべて既読" };
export const FirstTime: Example = {
  name: "初めての購読",
  args: {
    title: "記事はありません",
    children: <Action onClick={fn()}>購読を追加</Action>,
  },
};
export const NoMatch: Example = {
  name: "検索結果なし",
  args: { title: "一致する記事がありません" },
};
