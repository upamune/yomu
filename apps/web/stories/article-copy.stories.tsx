import type { Meta, StoryObj } from "@storybook/react-vite";

import { ArticleCopy } from "../src/components/story";
import { fixture } from "../src/testing/fixture";
import { ExampleReader } from "./examples";

const { articles } = fixture("demo");
const meta = {
  title: "Reader/ArticleCopy",
  component: ArticleCopy,
  decorators: [
    (Story) => (
      <ExampleReader>
        <main className="paper catalog-paper">
          <article className="story">
            <Story />
          </article>
        </main>
      </ExampleReader>
    ),
  ],
  args: { article: articles[0] },
} satisfies Meta<typeof ArticleCopy>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Photo: Example = { name: "写真のある記事" };
export const Quote: Example = {
  name: "引用箇所",
  args: { article: articles[1], p: "2" },
};
export const Text: Example = {
  name: "強調された見出し",
  args: { article: articles[2] },
};
export const NoText: Example = {
  name: "本文なし",
  args: { article: { ...articles[2], paragraphs: [] } },
};
