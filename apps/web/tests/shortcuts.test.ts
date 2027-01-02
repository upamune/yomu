import { expect, test } from "@playwright/test";

test("opening and navigating unread entries keeps rows until the view is reloaded", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 900 });
  await page.goto("/?data=demo&view=unread");

  const entries = page.locator(".entry");
  const count = page.locator(".library-list header small");

  await expect(entries).toHaveCount(4);
  await expect(count).toHaveText("4");

  const titles = await entries.evaluateAll((rows) =>
    rows.map((row) => row.getAttribute("title") ?? "")
  );

  await entries.first().click();

  await expect(entries).toHaveCount(4);
  await expect(entries.first()).toHaveAttribute("data-unread", "false");
  await expect(count).toHaveText("3");

  const titlesNow = () =>
    entries.evaluateAll((rows) =>
      rows.map((row) => row.getAttribute("title") ?? "")
    );

  await expect.poll(titlesNow).toEqual(titles);

  await page.keyboard.press("j");

  await expect(entries.nth(1)).toHaveAttribute("aria-current", "true");

  await page.keyboard.press("k");

  await expect(entries.first()).toHaveAttribute("aria-current", "true");
  await expect(entries).toHaveCount(4);
  await expect.poll(titlesNow).toEqual(titles);

  await page.keyboard.press("g");
  await page.keyboard.press("a");

  await expect(page).toHaveURL(/view=all/u);

  await page.keyboard.press("g");
  await page.keyboard.press("u");

  await expect(page).toHaveURL(/view=unread/u);
  await expect(entries.first()).not.toHaveAttribute("title", titles[0]);
  await expect
    .poll(() =>
      entries.evaluateAll((rows) =>
        rows.every((row) => row.dataset.unread === "true")
      )
    )
    .toBe(true);

  const remaining = await entries.evaluateAll((rows) =>
    rows.map((row) => row.getAttribute("title") ?? "")
  );

  expect(remaining).toEqual(titles.slice(titles.length - remaining.length));
  expect(remaining.length).toBeLessThan(titles.length);
  await expect(count).toHaveText(String(remaining.length));
});

test("command search, key hints and G sequences stay in sync", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 760 });
  await page.goto("/?data=demo");
  await page.locator(".entry").first().click();
  const original = page.getByRole("link", { name: "原文を開く" });
  const translation = page.getByRole("button", {
    name: "翻訳と本文の表示（V）",
  });

  await expect(original).toHaveAttribute("target", "_blank");
  await expect(original).toHaveAttribute("rel", /noreferrer/u);
  await expect(original).toHaveAttribute("href", /.+/u);
  await expect(original.locator("svg")).toBeVisible();
  await expect(original.locator("kbd")).toBeVisible();
  await expect(original.locator("kbd")).toHaveText("O");
  await expect(translation.locator("kbd")).toBeVisible();
  await expect(translation.locator("kbd")).toHaveText("V");

  const menu = page.locator(".translation-menu");

  await page.keyboard.press("v");

  await expect(menu).toBeVisible();

  await page.keyboard.press("v");

  await expect(menu).toHaveCount(0);

  await page.keyboard.press("v");

  await expect(menu).toBeVisible();

  await page.keyboard.press("Escape");

  await expect(menu).toHaveCount(0);

  const originalUrl = await original.getAttribute("href");

  await page.evaluate(() => {
    window.open = (url?: string | URL, target?: string, features?: string) => {
      document.body.dataset.opened = JSON.stringify([url, target, features]);
      return null;
    };
  });

  await page.keyboard.press("o");

  await expect
    .poll(() => page.evaluate(() => document.body.dataset.opened))
    .toBe(JSON.stringify([originalUrl, "_blank", "noopener,noreferrer"]));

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
    "スター"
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

test("reader shortcuts respect composition, held keys and cancelled jumps", async ({
  page,
}) => {
  await page.goto("/?data=demo");
  await page.locator(".entry").first().click();
  const path = page.url();
  const hints = page.locator(".jump-hints");
  const body = page.locator("body");

  await body.dispatchEvent("keydown", { key: "j", isComposing: true });
  await body.dispatchEvent("keydown", { key: "j", keyCode: 229 });
  await page.keyboard.press("g");

  await expect(hints).toBeVisible();

  await page.keyboard.press("j");

  await expect(hints).toHaveCount(0);
  await expect(page).toHaveURL(path);

  await page.keyboard.press("g");

  await expect(hints).toBeVisible();

  await page.locator(".story h1").click();

  await expect(hints).toHaveCount(0);

  await page.keyboard.down("s");

  await expect(
    page.getByRole("button", { name: "保存を解除（S）" })
  ).toBeVisible();

  await page.keyboard.down("s");
  await page.keyboard.up("s");

  await expect(
    page.getByRole("button", { name: "保存を解除（S）" })
  ).toBeVisible();

  await page.keyboard.press("Control+k");
  const query = page.getByRole("combobox");
  await query.pressSequentially("gs");

  await expect(query).toHaveValue("gs");
  await expect(hints).toHaveCount(0);
  await expect(page).not.toHaveURL(/view=saved/u);
});
