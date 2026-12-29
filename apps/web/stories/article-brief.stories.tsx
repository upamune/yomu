import type { Meta, StoryObj } from "@storybook/react-vite";

import { BriefStudy } from "./brief-study/prototype";

const meta = {
  title: "Reader/ArticleBrief",
  component: BriefStudy,
  args: { variant: "B", data: "demo", mode: "translating" },
  argTypes: {
    variant: {
      name: "配置",
      options: ["A", "B", "C"],
      control: "inline-radio",
    },
    data: { name: "記事", options: ["demo", "long"], control: "inline-radio" },
    mode: {
      name: "翻訳",
      options: ["original", "translating", "bilingual"],
      control: "select",
    },
  },
  render: (args) => <BriefStudy key={JSON.stringify(args)} {...args} />,
} satisfies Meta<typeof BriefStudy>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Compare: Story = { name: "要約と質問を比べる" };
export const Inline: Story = { name: "A　本文の冒頭", args: { variant: "A" } };
export const Sheet: Story = { name: "B　シートとサイドバー" };
export const Tabs: Story = { name: "C　タブ", args: { variant: "C" } };
export const Long: Story = {
  name: "長い記事と質問",
  args: { data: "long", mode: "bilingual" },
};
