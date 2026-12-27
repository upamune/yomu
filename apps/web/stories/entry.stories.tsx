import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { Entry } from "../src/components/list";
import type { Article } from "../src/lib/library";
import { useReader } from "../src/lib/view";
import { ExampleReader } from "./examples";

interface Options {
  read: boolean;
  saved: boolean;
  selected: boolean;
  image: boolean;
  level: Article["level"];
  headline: string;
  index: number;
}

function Sample({
  read,
  saved,
  selected,
  image,
  level,
  headline,
  index,
}: Options) {
  const { library } = useReader();
  const article = library.articles[index];
  const [clicked, setClicked] = useState(false);
  return (
    <div className="catalog-entry">
      <Entry
        article={{
          ...article,
          title: headline,
          read: clicked || read,
          saved,
          level,
          image: image ? article.image : undefined,
        }}
        selected={selected || clicked}
        onClick={() => setClicked(!clicked)}
      />
    </div>
  );
}
const meta = {
  title: "Reader/Entry",
  component: Sample,
  parameters: { layout: "centered" },
  decorators: [
    (Story) => (
      <ExampleReader>
        <Story />
      </ExampleReader>
    ),
  ],
  args: {
    read: false,
    saved: false,
    selected: false,
    image: true,
    level: "off",
    headline: "フィヨルドを渡る、35分の通勤",
    index: 0,
  },
  argTypes: {
    level: { options: ["off", "highlight", "star"], control: "inline-radio" },
    index: { control: { type: "range", min: 0, max: 4 } },
  },
} satisfies Meta<typeof Sample>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Unread: Example = { name: "未読" };
export const Selected: Example = {
  name: "選択中",
  args: { selected: true, read: true, level: "star" },
};
export const Saved: Example = {
  name: "あとで読む",
  args: { saved: true, level: "highlight", image: false },
};
export const Long: Example = {
  name: "長い見出し",
  args: {
    headline:
      "【冬のダイヤ改正】朝のフェリーと高速バスの乗り継ぎについて、港から空港までの所要時間と折りたたみ自転車の持ち込み方法",
  },
};
export const NoTitle: Example = {
  name: "タイトルなし",
  args: { headline: "", image: false },
};
export const Rtl: Example = {
  name: "右から左に読む見出し",
  args: { headline: "مواعيد العبّارة في الشتاء", index: 3 },
};
