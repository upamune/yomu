import type { Preview } from "@storybook/react-vite";
import { useLayoutEffect } from "react";
import { useGlobals } from "storybook/preview-api";

import { Appearance } from "../stories/appearance";

import "../src/styles.css";
import "../stories/catalog.css";

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "紙面の配色",
      toolbar: {
        icon: "mirror",
        items: [
          { value: "light", title: "ライト" },
          { value: "dark", title: "ダーク" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light" },
  parameters: {
    layout: "fullscreen",
    backgrounds: { disable: true },
    options: {
      storySort: {
        order: [
          "Yomu",
          ["Overview", "Brand", "Tokens"],
          "Controls",
          "Reader",
          "Feedback",
          "Screens",
        ],
      },
    },
  },
  decorators: [
    function Theme(Story, { globals }) {
      const [, update] = useGlobals();
      const dark = globals.theme === "dark";
      useLayoutEffect(() => {
        document.documentElement.lang = "ja";
        document.documentElement.classList.toggle(
          "dark",
          globals.theme === "dark"
        );
      }, [globals.theme]);
      return (
        <Appearance
          value={{
            dark,
            toggle: () => update({ theme: dark ? "light" : "dark" }),
          }}
        >
          <Story />
        </Appearance>
      );
    },
  ],
};
export default preview;
