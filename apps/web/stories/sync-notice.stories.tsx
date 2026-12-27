import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { SyncNotice } from "../src/components/connection";

const meta = {
  title: "Feedback/SyncNotice",
  component: SyncNotice,
  decorators: [
    (Story) => (
      <output className="toast">
        <Story />
      </output>
    ),
  ],
  args: {
    pending: 2,
    offline: true,
    error: "",
    conflicts: 0,
    retry: fn(),
    resolve: fn(),
  },
  argTypes: {
    pending: { control: { type: "number", min: 0 } },
    conflicts: { control: { type: "number", min: 0 } },
  },
} satisfies Meta<typeof SyncNotice>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Unsent: Example = { name: "未同期" };
export const Conflicts: Example = {
  name: "同期の競合",
  args: { offline: false, conflicts: 3, pending: 0 },
};
export const Many: Example = {
  name: "未同期とエラー",
  args: {
    pending: 1000,
    conflicts: 16,
    error: "ネットワークに接続できませんでした。",
  },
};
