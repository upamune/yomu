import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";

import { PairForm } from "../src/components/connection";

const meta = {
  title: "Screens/PairForm",
  component: PairForm,
  args: { busy: false, error: "", submit: fn(), clearError: fn() },
  argTypes: { submit: { control: false }, clearError: { control: false } },
} satisfies Meta<typeof PairForm>;
export default meta;
type Example = StoryObj<typeof meta>;

const invalid = "ワンタイムコードを確認して、もう一度お試しください。";

function Registration() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <PairForm
      busy={busy}
      error={error}
      clearError={() => setError("")}
      submit={() => {
        setBusy(true);
        setError("");
        setTimeout(() => {
          setBusy(false);
          setError(invalid);
        }, 900);
      }}
    />
  );
}

export const TryRegistration: Example = {
  name: "入力と再試行",
  render: () => <Registration />,
};
export const Pending: Example = { name: "登録中", args: { busy: true } };
export const Failure: Example = {
  name: "コードエラー",
  args: { error: invalid },
};
