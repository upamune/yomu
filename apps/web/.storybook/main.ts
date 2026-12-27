import path from "node:path";

import type { StorybookConfig } from "@storybook/react-vite";
import tailwindcss from "@tailwindcss/vite";

const storybook: StorybookConfig = {
  stories: ["../stories/overview.stories.tsx", "../stories/**/*.stories.tsx"],
  framework: {
    name: "@storybook/react-vite",
    options: { builder: { viteConfigPath: null } },
  },
  staticDirs: [],
  addons: ["@storybook/addon-docs", "@storybook/addon-a11y"],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  viteFinal(config) {
    // No application router, Nitro server, API proxy or offline worker.
    config.plugins = [...(config.plugins ?? []), tailwindcss()];
    config.publicDir = false;
    config.resolve = {
      ...config.resolve,
      alias: [
        {
          find: /^(?:\.\.\/lib|\.)\/session$/u,
          replacement: path.resolve("stories/preview-session.ts"),
        },
        ...(Array.isArray(config.resolve?.alias) ? config.resolve.alias : []),
      ],
    };
    config.server = {
      ...config.server,
      fs: {
        allow: [
          process.cwd(),
          path.resolve("../../prototype/images"),
          path.resolve("../../packages"),
        ],
      },
    };
    return config;
  },
};
export default storybook;
