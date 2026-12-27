import type { Meta, StoryObj } from "@storybook/react-vite";

import { Notes, Research } from "../src/components/notebook";
import { ExampleReader } from "./examples";

function Notebook({ question }: { question: boolean }) {
  return <ExampleReader>{question ? <Research /> : <Notes />}</ExampleReader>;
}
const meta = { title: "Screens/Notebook", component: Notebook } satisfies Meta<
  typeof Notebook
>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Annotations: Example = {
  name: "引用と注釈をタグで探す",
  args: { question: false },
};
export const LibraryQuestion: Example = {
  name: "ライブラリ全体に質問",
  args: { question: true },
};
