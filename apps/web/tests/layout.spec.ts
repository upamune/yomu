import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function boundaries(page: Page) {
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        ".paper,.shelf,.library-list,.tools,.byline,.list-scroll,.entry,.by,button,.sheet,.reader,.workspace,.test-switch,html"
      ),
    ]
      .filter(
        (e) =>
          e.clientWidth &&
          e.scrollWidth > e.clientWidth + 1 &&
          !e.matches(".one-line")
      )
      .map((x) => [x.className, x.clientWidth, x.scrollWidth])
  );

  expect(overflow).toEqual([]);
}
for (const width of [320, 680, 1440, 2560]) {
  for (const mode of ["demo", "worst", "one", "empty", "huge"]) {
    test(`break-ui ${mode} ${width}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width > 1000 ? 950 : 760 });
      await page.goto(`/?data=${mode}`);

      await expect(page.locator(".workspace")).toBeVisible();

      const rows = page.locator(".entry");
      await (mode==="empty"?expect(rows).toHaveCount(0):expect(rows.first()).toBeVisible())
      if (mode === "one") {
        await expect(rows).toHaveCount(1);
      }
      if (mode === "huge") {
        expect(await rows.count()).toBeLessThan(30);
      }
      await boundaries(page);
      if (!["demo", "worst"].includes(mode)) {
        return;
      }
        await page.screenshot({ path: testInfo.outputPath("list.png") });
        if (width === 320) {
          await rows.first().click();
        }

        await expect(page.locator(".story")).toBeVisible();

        await boundaries(page);
        await page.screenshot({ path: testInfo.outputPath("story.png") });
        await page.evaluate(() =>
          document.documentElement.classList.add("dark")
        );
        if (mode === "demo") {
          await page.screenshot({ path: `.local/dark-${width}.png` });
        }
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
          document.documentElement.classList.add("dark");
        });
        await boundaries(page);
        await page.screenshot({ path: testInfo.outputPath("large.png") });
    });
  }
}

test("drawer, IME, dark mode, deep links, changing width, navigation and keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/?data=demo");
  await page.getByRole("button", { name: "メニュー" }).click();
  await page.getByRole("button", { name: "ダークモード" }).click();

  await expect(page.locator("html")).toHaveClass("dark");

  await page.keyboard.press("Escape");
  await page.locator(".entry").first().click();

  await expect(page).toHaveURL(/item=a0/u);

  const path = page.url();
  await page.keyboard.press("/");
  const query = page.getByLabel("検索語");
  await query.fill("jk?fms");

  await expect(page).toHaveURL(path);

  await page.keyboard.press("Escape");
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "j", isComposing: true })
    )
  );

  await expect(page).toHaveURL(path);

  await page.setViewportSize({ width: 1200, height: 740 });

  await expect(page).toHaveURL(path);

  await page.keyboard.press("j");

  await expect(page).not.toHaveURL(path);

  await page.goBack();

  await expect(page).toHaveURL(path);

  await page.reload();

  await expect(page.locator(".story h1")).toContainText("フィヨルド");

  await page.locator(".test-switch").getByText("Empty").click();

  await expect(page.locator(".entry")).toHaveCount(0);

  await page.reload();

  await expect(page.getByText("記事はありません")).toBeVisible();
});
