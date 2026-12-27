import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function show(page: Page, id: string) {
  await page.goto(`/iframe.html?viewMode=story&id=${id}`);

  await expect(page.locator("#storybook-root > *").first(), id).toBeAttached();
  await expect(page.locator(".sb-show-errordisplay"), id).toHaveCount(0);
}

test("all stories render without a backend", async ({ page, request }) => {
  const response = await request.get("/index.json");
  const catalog: { entries: Record<string, { type: string; id: string }> } =
    await response.json();
  const stories = Object.values(catalog.entries).filter(
    (entry) => entry.type === "story"
  );

  expect(stories.length).toBeGreaterThan(50);

  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/v1/") || url.host !== "127.0.0.1:6491") {
      errors.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  for (const { id } of stories) {
    // oxlint-disable-next-line no-await-in-loop -- One browser page must navigate to one story at a time.
    await show(page, id);

    expect(errors, id).toEqual([]);
  }
});

test("save control responds, workspace supports keys and virtualizes rows", async ({
  page,
}) => {
  await show(page, "controls-articlebuttons--save");
  await page.getByRole("button", { name: "あとで読む（S）" }).click();

  await expect(
    page.getByRole("button", { name: "保存を解除（S）" })
  ).toBeVisible();

  await page.setViewportSize({ width: 1400, height: 760 });
  await show(page, "screens-workspace--standard");
  const title = page.locator(".story h1");

  await expect(title).toContainText("フィヨルド");

  await page.keyboard.press("j");

  await expect(title).toContainText("ポッドキャスト");

  await page.keyboard.press("Control+k");
  const query = page.getByRole("combobox");

  await expect(query).toBeFocused();

  await query.fill("G S");
  await query.press("Enter");

  await expect(page.locator(".shelf-row[aria-current]")).toContainText(
    "あとで読む"
  );

  await show(page, "screens-workspace--large-list");

  await expect(page.locator(".entry").first()).toBeVisible();
  expect(await page.locator(".entry").count()).toBeLessThan(50);
});

for (const width of [390, 1440]) {
  test(`pair button stays put during retry at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await show(page, "screens-pairform--try-registration");
    await page.getByLabel("使い切りコード").fill("SAMPLE");
    const button = page.locator(".pair button");
    const y = () => button.evaluate((el) => el.getBoundingClientRect().y);
    const start = await y();
    await button.click();

    await expect(button).toBeDisabled();
    expect(await y()).toBe(start);
    await expect(page.getByRole("alert")).toContainText("登録コード");
    expect(await y()).toBe(start);
  });
}
