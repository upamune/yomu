import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  timeout: 50_000,
  expect: { timeout: 12_000 },
  workers: 1,
  use: {
    launchOptions: { executablePath: process.env.YOMU_CHROMIUM },
    baseURL: "http://127.0.0.1:3098",
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "bun run dev --host 127.0.0.1 --port 3098 --strictPort",
      url: "http://127.0.0.1:3098",
      reuseExistingServer: false,
    },
    {
      command: "HOST=127.0.0.1 PORT=3398 bun run preview",
      url: "http://127.0.0.1:3398",
      reuseExistingServer: false,
    },
  ],
});
