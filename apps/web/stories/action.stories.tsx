import type { Meta, StoryObj } from "@storybook/react-vite";
import { ArrowRight, Plus } from "lucide-react";
import { fn } from "storybook/test";

import { Action } from "../src/components/ui/controls";

const meta = {
  title: "Controls/Action",
  component: Action,
  tags: ["autodocs"],
  parameters: { layout: "centered" },
  args: { primary: true, children: "購読する", onClick: fn(), disabled: false },
  argTypes: {
    children: { control: "text" },
    primary: { control: "boolean" },
    disabled: { control: "boolean" },
  },
} satisfies Meta<typeof Action>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Primary: Example = { name: "主操作" };
export const Secondary: Example = {
  name: "副操作",
  args: { primary: false, children: "後で設定する" },
};
export const Disabled: Example = { name: "無効", args: { disabled: true } };
export const LeadingIcon: Example = {
  name: "先頭にアイコン",
  args: {
    children: (
      <>
        <Plus />
        購読を追加
      </>
    ),
  },
};
export const LongLabel: Example = {
  name: "長い操作名",
  args: {
    children: (
      <>
        選択したフォルダのすべての記事を既読にする <ArrowRight />
      </>
    ),
  },
};
