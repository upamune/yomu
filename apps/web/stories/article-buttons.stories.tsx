import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentProps } from "react";
import { useArgs } from "storybook/preview-api";
import { fn } from "storybook/test";

import {
  OriginalLink,
  BookmarkButton,
  StarButton,
  UnreadButton,
} from "../src/components/article-buttons";

function RenderBookmarkButton(args: ComponentProps<typeof BookmarkButton>) {
  const [, update] = useArgs();
  return <BookmarkButton {...args} change={(active) => update({ active })} />;
}
function RenderStarButton(args: ComponentProps<typeof StarButton>) {
  const [, update] = useArgs();
  return <StarButton {...args} change={(active) => update({ active })} />;
}
function RenderUnreadButton(args: ComponentProps<typeof UnreadButton>) {
  const [, update] = useArgs();
  return <UnreadButton {...args} change={(active) => update({ active })} />;
}
const meta = {
  title: "Controls/ArticleButtons",
  component: BookmarkButton,
  parameters: { layout: "centered" },
  args: { active: false, change: fn() },
  argTypes: { change: { control: false } },
  render: RenderBookmarkButton,
} satisfies Meta<typeof BookmarkButton>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Save: Example = { name: "あとで読む" };
export const Saved: Example = { name: "保存済み", args: { active: true } };
export const Star: Example = {
  name: "スター",
  args: { active: true },
  render: RenderStarButton,
};
export const Read: Example = {
  name: "未読と既読",
  args: { active: true },
  render: RenderUnreadButton,
};
export const Original: Example = {
  name: "原文を開く",
  render: () => <OriginalLink href="https://example.org/" />,
  parameters: { controls: { disable: true } },
};
