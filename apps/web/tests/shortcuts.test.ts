import { expect, test } from "@playwright/test";

test("command search, key hints and G sequences stay in sync", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto("/?data=demo");
  await page.locator(".entry").first().click();
  const original = page.getByRole("link", { name: "原文を開く" });

  await expect(original).toHaveAttribute("target", "_blank");
  await expect(original).toHaveAttribute("rel", /noreferrer/u);
  await expect(original).toHaveText("");
  await expect(original.locator("svg")).toBeVisible();

  const save = page.getByRole("button", { name: "あとで読む（S）" });

  await expect(save.locator("kbd")).toBeVisible();

  await page.keyboard.press("g");

  await expect(page.locator(".jump-hints")).toContainText("あとで読む");

  await page.keyboard.press("Escape");

  await expect(page.locator(".jump-hints")).toHaveCount(0);

  await page.keyboard.press("s");

  await expect(
    page.getByRole("button", { name: "保存を解除（S）" })
  ).toBeVisible();

  await page.keyboard.press("g");
  await page.keyboard.press("s");

  await expect(page).toHaveURL(/view=saved/u);
  await expect(page.locator(".shelf-row[aria-current] kbd")).toHaveText([
    "G",
    "S",
  ]);

  await page.keyboard.press("?");

  await expect(page.getByRole("dialog")).toContainText("キーボード操作");

  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+k");
  const query = page.getByRole("combobox");

  await expect(query).toBeFocused();

  await query.pressSequentially("jkfms");

  await expect(page.getByRole("dialog")).toContainText(
    "一致する操作がありません"
  );

  await query.fill("未読");
  await query.evaluate((input) =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        isComposing: true,
      })
    )
  );

  await expect(query).toBeVisible();

  await query.fill("");
  await query.press("ArrowUp");

  await expect(page.getByRole("option", { selected: true })).toContainText(
    "Wiki"
  );

  await query.press("ArrowDown");

  await expect(page.getByRole("option", { selected: true })).toContainText(
    "検索"
  );

  await query.fill("G U");
  await query.press("Enter");

  await expect(page).toHaveURL(/view=unread/u);

  await page.keyboard.press("g");

  await expect(page.locator(".jump-hints")).toBeVisible();
  await expect(page.locator(".jump-hints")).toHaveCount(0);

  await page.keyboard.press("a");

  await expect(page).toHaveURL(/view=unread/u);
});
