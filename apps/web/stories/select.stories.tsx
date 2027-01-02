import type { Meta, StoryObj } from "@storybook/react-vite";

import { Select } from "../src/components/ui/select";

const meta = {
  title: "Controls/Select",
  component: Select,
  tags: ["autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta<typeof Select>;
export default meta;
type Example = StoryObj<typeof meta>;

export const Standard: Example = {
  name: "標準と無効",
  render: () => (
    <div>
      <label>
        表示テーマ
        <Select aria-label="表示テーマ" defaultValue="light" name="theme">
          <option value="light">ライト</option>
          <option value="dark">ダーク</option>
          <option value="system">システムに合わせる</option>
        </Select>
      </label>
      <label>
        通知頻度
        <Select
          aria-label="通知頻度"
          defaultValue="daily"
          disabled
          name="frequency"
        >
          <option value="daily">1日1回</option>
          <option value="weekly">週1回</option>
        </Select>
      </label>
    </div>
  ),
};
