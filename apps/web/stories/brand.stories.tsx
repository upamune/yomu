import type { Meta, StoryObj } from "@storybook/react-vite";

import { Brand } from "../src/components/ui/brand";

const meta = {
  title: "Yomu/Brand",
  component: Brand,
  parameters: { layout: "centered" },
} satisfies Meta<typeof Brand>;
export default meta;
type Example = StoryObj<typeof meta>;
export const Regular: Example = { name: "C2 薄紙と03 丸い線" };
export const Registration: Example = {
  name: "登録画面",
  render: () => (
    <div className="pair">
      <Brand />
    </div>
  ),
};
