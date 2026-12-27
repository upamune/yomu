import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { Connection } from "../src/components/connection";

const meta = {
  title: "Feedback/Connection",
  component: Connection,
  args: { offline: false, error: "", retry: fn() },
} satisfies Meta<typeof Connection>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Loading: Example = { name: "同期中" };
export const Offline: Example = { name: "オフライン", args: { offline: true } };
export const ErrorMessage: Example = {
  name: "再接続",
  args: {
    error: "サーバーに接続できません。接続先とネットワークを確認してください。",
  },
};
