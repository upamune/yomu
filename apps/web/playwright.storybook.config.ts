import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:6491";
export default defineConfig({
  testDir: "stories",
  testMatch: "catalog.test.ts",
  timeout: 90_000,
  workers: 1,
  use: {
    launchOptions: { executablePath: process.env.YOMU_CHROMIUM },
    baseURL,
    locale: "ja-JP",
    screenshot: "only-on-failure",
  },
  webServer: {
    command:
      "python3 -m http.server 6491 --protocol HTTP/1.1 --bind 127.0.0.1 --directory .local/storybook",
    url: `${baseURL}/index.json`,
    stderr: "ignore",
  },
});
