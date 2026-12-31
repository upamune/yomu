import type { Meta, StoryObj } from "@storybook/react-vite";

import { Stamp } from "../src/components/common";
import { ArticleMeta } from "../src/components/list";
import { Citations } from "../src/components/proposals";
import { Tags } from "../src/components/story";
import { citationFor } from "../src/lib/view";
import { fixture } from "../src/testing/fixture";
import { ExampleReader } from "./examples";

const { articles, sources } = fixture("demo");
const [worst] = fixture("worst").articles;
const meta = {
  title: "Reader/Metadata",
  decorators: [
    (Story) => (
      <ExampleReader>
        <div className="catalog-entry">
          <Story />
        </div>
      </ExampleReader>
    ),
  ],
  parameters: { layout: "centered" },
} satisfies Meta;
export default meta;
type Example = StoryObj<typeof meta>;
export const Source: Example = {
  name: "配信元と時刻",
  render: () => <ArticleMeta article={articles[0]} />,
};
export const Stamps: Example = {
  name: "配信元アイコン",
  render: () => (
    <div className="inline">
      {sources.map(({ id }) => (
        <Stamp key={id} id={id} />
      ))}
    </div>
  ),
};
export const LongSource: Example = {
  name: "長い配信元名と保存状態",
  render: () => <ArticleMeta article={worst} />,
};
export const ManyTags: Example = {
  name: "タグ",
  render: () => <Tags tags={worst.tags} />,
};
export const References: Example = {
  name: "回答の出典",
  render: () => (
    <Citations items={[citationFor(articles[0]), citationFor(articles[2])]} />
  ),
};
