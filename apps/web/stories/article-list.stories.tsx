import type { Meta, StoryObj } from "@storybook/react-vite";

import { ExampleReader, List } from "./examples";
import type { Mode } from "./examples";

function PreviewList({ mode }: { mode: Mode }) {
  return (
    <ExampleReader key={mode} mode={mode}>
      <div className="catalog-list">
        <List />
      </div>
    </ExampleReader>
  );
}
const meta = {
  title: "Reader/ArticleList",
  component: PreviewList,
  args: { mode: "demo" },
  argTypes: {
    mode: {
      options: ["demo", "worst", "empty", "one", "huge"],
      control: "select",
    },
  },
} satisfies Meta<typeof PreviewList>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Default: Example = { name: "見出し一覧" };
export const Worst: Example = {
  name: "長文と画像なし",
  args: { mode: "worst" },
};
export const Empty: Example = { name: "初回起動", args: { mode: "empty" } };
export const Large: Example = {
  name: "仮想スクロール 1,000件",
  args: { mode: "huge" },
};
