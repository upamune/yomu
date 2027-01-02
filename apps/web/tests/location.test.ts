import { expect, test } from "@playwright/test";

test("translation modes survive history, direct links and width changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 810 });
  await page.goto("/?data=quote");
  const story = page.locator("article.story");
  const lines = story.locator(".translation");

  await expect(lines).toHaveCount(2);

  await page.keyboard.press("1");

  await expect(page).toHaveURL(/translation=original/u);
  await expect(lines).toHaveCount(0);

  await page.reload();

  await expect(story).toContainText("Check the new departure");
  await expect(lines).toHaveCount(0);

  await page.keyboard.press("v");
  const menu = page.locator(".translation-menu");

  await expect(menu).toBeVisible();

  await menu.getByRole("button", { name: /原文で読む/u }).press("2");

  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/translation=bilingual/u);

  const parallel = page.url();

  expect(new URL(parallel).searchParams.get("item")).toBe("a0");
  await expect(lines).toHaveCount(2);

  await page.keyboard.press("3");

  await expect(page).toHaveURL(/translation=translated/u);
  await expect(story).not.toContainText("Check the new departure");

  await page.goBack();

  await expect(page).toHaveURL(parallel);
  await expect(lines).toHaveCount(2);

  await page.goForward();

  await expect(story.locator("[data-translated=true]")).toHaveCount(2);

  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto(parallel);

  await expect(lines.first()).toBeVisible();

  await page.keyboard.press("t");

  await expect(page).toHaveURL(/translation=paragraph-\d/u);

  await page.reload();

  await expect(lines).toHaveCount(1);

  await page.keyboard.press("j");

  await expect(page).not.toHaveURL(/translation=/u);

  await page.goBack();

  await expect(lines).toHaveCount(1);
});

test("focus, a docked memo filter and reading mode are independently addressable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto("/?data=quote&item=a0&revision=1&translation=bilingual");

  await expect(page.locator(".translation")).toHaveCount(2);

  await page.getByRole("button", { name: "本文だけを表示" }).click();

  await expect(page).toHaveURL(/focus=1/u);

  const focused = page.url();
  await page.getByRole("button", { name: "記事のメモ" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "ハイライト", exact: true }).click();

  await expect(page).toHaveURL(/panel=memos.*tab=highlights/u);

  await page.reload();

  await expect(
    dialog.getByRole("button", { name: "ハイライト", exact: true })
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-focused",
    "true"
  );
  await expect(page.locator(".translation")).toHaveCount(2);

  await page.goBack();

  await expect(page).toHaveURL(focused);
  await expect(dialog).toHaveCount(0);

  await page.goForward();

  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "閉じる" }).click();

  await expect(page).toHaveURL(focused);

  await page.goBack();

  await expect(page).not.toHaveURL(/focus=1/u);
});

test("restoring chapters never starts playback or exposes a draft", async ({
  page,
}) => {
  await page.goto("/?data=interview&item=a0");
  const chapters = page.locator(".chapters");
  await chapters.locator("summary").click();

  await expect(page).toHaveURL(/chapters=1/u);

  await page.reload();

  await expect(chapters).toHaveAttribute("open", "");
  await expect(page.locator("audio")).toHaveJSProperty("paused", true);

  await page.getByRole("button", { name: "記事のメモ" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").last().fill("private-memo-draft");

  await expect(page).not.toHaveURL(/private-memo-draft/u);

  await page.goBack();

  await expect(dialog).toHaveCount(0);

  await page.goForward();

  await expect(dialog.getByRole("textbox").last()).toHaveValue(
    "private-memo-draft"
  );
});

test("a bad link cannot trigger a translation or open an arbitrary dialog", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/translation-jobs")) {
      calls.push(req.url());
    }
  });
  await page.goto(
    "/?data=worst&item=a0&translation=paragraph-999999&panel=constructor&focus=false"
  );

  await expect(page.locator("article.story")).toBeVisible();
  await expect(page.locator(".workspace")).toHaveAttribute(
    "data-focused",
    "false"
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".translation-status")).toHaveCount(0);

  await page.goto("/?data=worst&translation=translated");

  await expect(page.locator("article.story")).toBeVisible();
  await expect(page.locator(".translation-status")).toHaveCount(0);
  expect(calls).toEqual([]);
});
