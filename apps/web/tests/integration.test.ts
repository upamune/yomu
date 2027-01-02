import { spawn } from "node:child_process";
import { once } from "node:events";

import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

async function pair(page: Page, code: string) {
  await page.goto("http://127.0.0.1:3399/");

  await expect(page.getByText("このブラウザーを登録")).toBeVisible();

  await page.screenshot({ path: ".local/pair.png" });
  await page.getByRole("button", { name: "次へ", exact: true }).click();
  await page.getByLabel("ワンタイムコード").fill(code);
  await page.getByRole("button", { name: "ライブラリを開く" }).click();

  await expect(page.locator(".workspace")).toBeVisible();
}

async function firstVisibleParagraph(page: Page) {
  return await page.locator(".paper").evaluate((paper) => {
    const { top } = paper.getBoundingClientRect();
    return [...paper.querySelectorAll<HTMLElement>("[data-paragraph]")].find(
      (node) => node.getBoundingClientRect().bottom > top
    )?.dataset.paragraph;
  });
}

test("Nitro → host → Blood → SQLite, offline replay and citation", async ({
  page,
  context,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true }).first();
    const dialog = page.getByRole("dialog");
    await pair(page, data.toString().trim());

    await expect(page.locator(".test-switch")).toHaveCount(0);

    await button("購読を追加").click();
    await page
      .getByLabel("サイトまたはフィードの URL")
      .fill("https://example.org/feed");
    await button("フィードを探す").click();

    await expect(dialog).toContainText("航海日誌");

    await button("購読する").click();

    await expect(page.locator(".entry")).toHaveCount(3);

    await page.locator(".entry").first().click();
    const story = page.locator("article.story");

    await expect(story).toContainText("明日の始発");

    const path = page.url();
    await page.keyboard.press("j");

    await expect(page).not.toHaveURL(path);

    await page.goBack();

    await expect(page).toHaveURL(path);

    await page.keyboard.press("/");
    const query = page.getByLabel("検索語");
    await query.fill("気温");
    await query.press("Enter");

    await expect(page.locator(".entry")).toHaveCount(3);

    await button("一覧の操作").click();
    await button("この検索を保存").click();

    await expect(dialog).toHaveCount(0);

    await page.locator(".entry").first().click();
    await page.waitForFunction(async () => {
      const registration = await navigator.serviceWorker.ready;
      return Boolean(registration.active);
    });
    await context.setOffline(true);
    await page.keyboard.press("s");

    await expect(button("保存を解除（S）")).toBeVisible();

    const less = button("似た記事を減らしたい");
    await less.click();

    await expect(less).toHaveAttribute("aria-pressed", "true");

    await page
      .locator('[data-paragraph="21"]')
      .evaluate((el) => el.scrollIntoView({ block: "start" }));

    await expect.poll(() => firstVisibleParagraph(page)).toBe("21");
    await expect(page.getByRole("status")).toContainText(/未同期 [2-9]/u);

    await page.setViewportSize({ width: 345, height: 754 });

    await expect.poll(() => firstVisibleParagraph(page)).toBe("21");

    await page.reload({ waitUntil: "domcontentloaded" });

    await expect.poll(() => firstVisibleParagraph(page)).toBe("21");

    await page.setViewportSize({ width: 1280, height: 720 });

    await expect.poll(() => firstVisibleParagraph(page)).toBe("21");

    await expect(button("保存を解除（S）")).toBeVisible();
    await expect(less).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("status")).toContainText("未同期");

    await context.setOffline(false);

    await expect(page.getByRole("status")).toHaveCount(0);

    await page.reload();

    await expect(button("保存を解除（S）")).toBeVisible();

    await expect(less).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("r");
    await dialog.getByRole("button", { name: "読みたい" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(less).toHaveAttribute("aria-pressed", "false");
    await expect(button("似た記事をもっと読みたい")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    await page
      .locator('[data-paragraph="12"]')
      .evaluate((el) => el.scrollIntoView({ block: "start" }));

    await expect.poll(() => firstVisibleParagraph(page)).toBe("12");

    await page.keyboard.press("2");

    await expect(page.locator(".translation").first()).toContainText("確認訳");

    await expect.poll(() => firstVisibleParagraph(page)).toBe("12");

    await page.keyboard.press("3");

    await expect(page.locator("[data-paragraph]").first()).toContainText(
      "確認訳"
    );

    await page.keyboard.press("1");
    await page.locator(".paper").evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.keyboard.press("t");

    await expect(page.locator(".translation")).toHaveCount(1);

    await page.keyboard.press("a");

    await expect(dialog.locator("blockquote")).toContainText("明日の始発");
    await expect(dialog.locator("blockquote")).not.toContainText("確認訳");

    const question = page.getByLabel("質問", { exact: true });
    await question.fill("明日の始発は？");
    await question.press("Control+Enter");

    await expect(dialog).toContainText("確認用");

    await dialog.locator(".answer summary").first().click();
    await dialog.locator(".reference").first().click();
    const citationUrl = page.url();

    await page.locator(".shelf").getByRole("button", { name: /紀行/u }).click();
    await button("一覧の操作").click();
    await button("購読元を管理").click();
    await button("今すぐ更新").click();

    await expect(page.locator(".entry").first()).toContainText("第2版");

    await button("閉じる").click();

    await page.goto(citationUrl);

    await expect(story).toContainText("第1版");
    await expect(story.locator(".cited")).toContainText("明日の始発");

    await button("最新版を開く").click();

    await expect(story).toContainText("第2版");

    await button("設定").click();
    await dialog.getByText("関心の学習", { exact: true }).click();
    await dialog.getByRole("button", { name: "判定を検証" }).click();
    await button("評価する記事を選ぶ").click();
    await button("読みたい").click();

    await expect(dialog).toContainText("スター的中率");

    await button("閉じる").click();
    await button("設定").click();
    await button("ブリーフィングと外部配信").click();
    const time = dialog.getByLabel("時刻", { exact: true });

    await expect(time).toHaveValue("07:30");

    await time.fill("08:00");
    await button("配信設定を保存").click();

    await expect(dialog).toHaveCount(0);

    await button("設定").click();
    await button("ブリーフィングと外部配信").click();

    await expect(dialog.getByLabel("時刻", { exact: true })).toHaveValue(
      "08:00"
    );
    await expect(
      dialog.getByRole("button", { name: "時刻を追加" })
    ).toHaveCount(0);

    await dialog.getByLabel("朝のブリーフィングを届ける").uncheck();
    await button("配信設定を保存").click();

    await expect(dialog).toHaveCount(0);

    await button("設定").click();
    await button("ブリーフィングと外部配信").click();

    await expect(
      dialog.getByLabel("朝のブリーフィングを届ける")
    ).not.toBeChecked();
    await expect(dialog.getByLabel("時刻", { exact: true })).toBeDisabled();
    await expect(dialog).toContainText("配信は停止中です");

    await dialog.getByLabel("朝のブリーフィングを届ける").check();
    await dialog.getByLabel("時刻", { exact: true }).fill("07:30");
    await button("配信設定を保存").click();

    await expect(dialog).toHaveCount(0);

    await button("設定").click();
    await button("ブリーフィングと外部配信").click();

    await expect(dialog.getByLabel("時刻", { exact: true })).toHaveValue(
      "07:30"
    );

    await button("閉じる").click();
    await button("購読を追加").click();
    await page
      .getByLabel("サイトまたはフィードの URL")
      .fill("https://example.org/news");
    await button("フィードを探す").click();
    await dialog.getByText("記事タイトル 0").click();
    await dialog.getByText("記事タイトル 1").click();
    await button("抽出結果を試し読み").click();

    await expect(dialog).toContainText("抽出した記事（5）");

    await button("購読する").click();

    await expect(page.locator(".entry")).toHaveCount(5);

    await button("設定").click();
    await dialog.getByText("AI の設定").click();
    await dialog.getByText("自動保存と要約").click();
    await dialog
      .getByLabel("保存した記事の要点・話題・質問例")
      .selectOption("mock");
    await dialog.getByText("設定を保存").click();

    await expect(
      dialog.getByRole("button", { name: "自動保存と要約" })
    ).toContainText("要約オン");

    // Send the next shortcut as soon as the settings dialog leaves the DOM.
    await dialog.evaluate((sheet) => {
      const closed = new MutationObserver(() => {
        if (!sheet.isConnected) {
          closed.disconnect();
          document.body.dispatchEvent(
            new KeyboardEvent("keydown", { key: "l", bubbles: true })
          );
        }
      });
      closed.observe(document.body, { childList: true, subtree: true });
    });
    await button("閉じる").click();

    await expect(
      dialog.getByRole("tab", { name: "あとで読む", selected: true })
    ).toBeVisible();

    await page.getByLabel("記事の URL").fill("https://example.org/essay");
    await dialog.getByLabel("保存メモ（任意）").fill("乗り継ぎが気になった");
    const feedTab = dialog.getByRole("tab", { name: "購読" });
    await feedTab.hover();
    const initialTop = await feedTab.evaluate(
      (tab) => tab.getBoundingClientRect().top
    );
    await feedTab.click();

    expect(
      await feedTab.evaluate((tab) => tab.getBoundingClientRect().top)
    ).toBeCloseTo(initialTop, 0);

    await expect(page.getByLabel("サイトまたはフィードの URL")).toHaveValue(
      "https://example.org/essay"
    );
    await expect(
      dialog.getByRole("button", { name: "あとで読むに追加" })
    ).toHaveCount(0);
    await expect(dialog.getByLabel("フォルダ")).toHaveCount(0);

    await feedTab.press("ArrowLeft");

    await expect(page.getByLabel("記事の URL")).toHaveValue(
      "https://example.org/essay"
    );
    await expect(
      dialog.getByRole("button", { name: "フィードを探す" })
    ).toHaveCount(0);

    await dialog
      .getByRole("button", { name: "あとで読むに追加", exact: true })
      .click();

    await expect(page.locator(".story h1")).toContainText("船のデッキ");

    await button("記事のメモ（B）").click();

    await expect(dialog).toContainText("乗り継ぎが気になった");

    const memo = dialog.getByLabel("メモを書く");
    await memo.fill("週末に読む");
    await memo.dispatchEvent("keydown", {
      key: "Enter",
      metaKey: true,
      isComposing: true,
    });

    await expect(memo).toHaveValue("週末に読む");

    await memo.press("Meta+Enter");

    await expect(dialog.locator(".memo-row")).toHaveCount(2);

    await dialog.locator(".memo-row").first().getByText("編集").click();
    await dialog.getByLabel("メモを編集").fill("行きの時刻を調べる");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();

    await expect(dialog).toContainText("行きの時刻を調べる");

    await dialog
      .getByRole("button", { name: "ハイライト", exact: true })
      .click();

    await expect(dialog.locator(".memo-row")).toHaveCount(0);

    await dialog.getByRole("button", { name: "すべて", exact: true }).click();

    await expect(dialog.locator(".memo-row")).toHaveCount(2);

    await dialog.getByRole("button", { name: "閉じる", exact: true }).click();

    await expect(page).toHaveURL(/view=saved/u);

    await page.getByText("要点と質問").click({ timeout: 10_000 });

    await expect(page.locator(".later-brief")).toContainText("夜の港から出発");

    const prompt = page.locator(".later-brief button").first();
    const suggestion = (await prompt.textContent()) ?? "";
    await prompt.click();

    await expect(dialog.locator(".message.question")).toHaveText(suggestion);
    await expect(dialog.locator(".message.answer")).toBeVisible();

    await button("回答をメモに追加").click();

    await expect(dialog.locator(".memo-row")).toHaveCount(3);
    await expect(dialog.locator(".memo-row").first()).toContainText("AI");

    await button("閉じる").click();

    await button("記事の操作").click();
    await button("記事を再読み込み").click();

    await expect(page.locator(".story")).toContainText("朝の到着です。");

    const photo = page.locator(".reader-photo");
    const retry = photo.getByRole("button", { name: "画像を再読み込み" });

    await expect(retry).toBeVisible();

    const caption = photo.locator("figcaption");
    const captionTop = () =>
      caption.evaluate((el) => el.getBoundingClientRect().top);
    await retry.scrollIntoViewIfNeeded();
    const beforeRetry = await captionTop();
    const failed = page.waitForResponse("**/v1/media/inline/**");
    await retry.click();
    const missing = await failed;

    expect(missing.status()).toBe(404);
    await expect(retry).toBeVisible();
    expect(await captionTop()).toBeCloseTo(beforeRetry, 0);

    await page.route("**/v1/media/inline/**", (route) =>
      route.fulfill({
        path: "../../prototype/images/ferry.jpg",
        contentType: "image/jpeg",
      })
    );
    await button("記事の操作").click();
    const beforeReload = await captionTop();
    await button("記事を再読み込み").click();

    await expect(photo.locator("img")).toBeVisible();
    await expect
      .poll(() =>
        photo
          .locator("img")
          .evaluate((img: HTMLImageElement) => img.naturalWidth)
      )
      .toBeGreaterThan(0);
    expect(await captionTop()).toBeCloseTo(beforeReload, 0);

    await page.unroute("**/v1/media/inline/**");

    await button("記事のメモ（B）").click();

    await expect(dialog).toContainText("行きの時刻を調べる");
    await expect(dialog).toContainText("乗り継ぎが気になった");

    await dialog.getByRole("button", { name: "閉じる", exact: true }).click();

    await expect(page.locator(".story")).not.toContainText("送信");
    await expect(page.locator(".later-brief")).toHaveCount(0);

    await button("記事の操作").click();
    await button("要約を作成").click();

    await expect(page.locator(".later-brief")).toContainText("要点と質問", {
      timeout: 10_000,
    });

    await page.keyboard.press("e");

    await expect(page.locator(".story h1")).not.toContainText("船のデッキ");

    await page.keyboard.press("g");
    await page.keyboard.press("e");

    await expect(page).toHaveURL(/view=archive/u);
    await expect(page.locator(".later-brief")).toContainText("夜の港から出発");

    await page.locator("[data-paragraph]").first().selectText();
    await page.keyboard.press("h");
    await dialog.getByLabel("注釈").fill("もう一度読む");
    await dialog.getByLabel("タグ").fill("船 海");
    await button("ハイライトを保存").click();

    await expect(page.locator(".passage mark").first()).toBeVisible();

    await page.reload();

    await expect(page.locator(".passage mark").first()).toBeVisible();

    const desktop = page.viewportSize() ?? { width: 1280, height: 720 };
    await button("記事のメモ（B）").click();
    await page.setViewportSize({ width: 390, height: 845 });

    await expect(dialog.locator(".memo-row")).toHaveCount(4);

    await button("ハイライト").click();

    await expect(dialog.locator(".memo-row")).toHaveCount(1);
    await expect(dialog.locator(".memo-row")).toContainText("もう一度読む");

    await dialog.locator(".memo-quote").click();

    await expect(dialog).toHaveCount(0);

    await page.setViewportSize(desktop);

    await page.keyboard.press("n");
    await dialog.getByLabel("タグで絞り込む").selectOption("船");

    await expect(dialog).toContainText("もう一度読む");

    await dialog.locator(".quote").click();
    await page.keyboard.press("q");
    await dialog.getByLabel("質問", { exact: true }).fill("夜の港から出発");
    await button("送信前に資料を探す").click();

    await expect(dialog.getByRole("checkbox").first()).toBeChecked();

    await button("選んだ資料で質問").click();

    await expect(dialog.locator(".reference").first()).toContainText(
      "夜の港から出発"
    );

    await button("閉じる").click();

    await button("設定").click();
    await dialog.getByRole("button", { name: "端末の管理" }).click();
    await button("ワンタイムコードを発行").click();

    await expect(
      dialog.getByRole("img", { name: "登録用 QR コード" })
    ).toBeVisible();
    await expect(dialog.locator(".code strong")).toHaveText(
      /^[0-9A-F]{4}(?: [0-9A-F]{4}){3}$/u
    );
    await expect(dialog.getByText(/残り .*1回のみ有効/u)).toBeVisible();
    await expect(button("コードをコピー")).toBeEnabled();
    await expect(button("再発行")).toBeEnabled();

    await button("閉じる").click();
    await button("設定").click();
    await dialog.getByText("同期とログアウト", { exact: true }).click();
    page.once("dialog", (d) => d.accept());
    await button("ログアウト").click();
    await page.waitForURL("http://127.0.0.1:3399/");
    await page.waitForLoadState();

    await expect(page.getByLabel("端末名", { exact: true })).toBeVisible();

    await page.reload();

    await expect(page.getByLabel("端末名", { exact: true })).toBeVisible();
  } finally {
    host.kill();
  }
});

test("RSS summaries and Japanese text arrive without saving, and translation works offline", async ({
  page,
  context,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await pair(page, data.toString().trim());
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    await click("購読を追加");
    await page
      .getByLabel("サイトまたはフィードの URL")
      .fill("https://example.org/feed");
    await click("フィードを探す");
    await click("購読する");

    await expect(page.locator(".entry")).toHaveCount(3);

    await click("設定");
    await click("AI の設定");
    await page.getByRole("button", { name: /RSS の要約 /u }).click();
    await click("新しいプロファイル");

    await expect(
      page.getByRole("combobox", { name: "モデル", exact: true })
    ).toBeDisabled();

    await page
      .getByRole("combobox", { name: "プロバイダー", exact: true })
      .selectOption("mock");
    await page.getByLabel("名前", { exact: true }).fill("速さ優先");
    await page
      .getByRole("combobox", { name: "モデル", exact: true })
      .selectOption("mock-fast");
    await click("作成して選択");

    await expect(
      page.getByRole("button", { name: /RSS の要約.*速さ優先/u })
    ).toBeVisible();

    await page.getByRole("button", { name: /記事への質問/u }).click();
    await page.getByRole("button", { name: /速さ優先/u }).click();

    await expect(
      page.getByRole("button", { name: /速さ優先.*2 用途/u })
    ).toBeVisible();

    await page.getByRole("button", { name: /記事への質問/u }).click();
    await click("現在の設定を複製して編集");
    await page
      .getByRole("combobox", { name: "モデル", exact: true })
      .selectOption("mock-long");
    await click("作成して選択");

    await expect(
      page.getByRole("button", { name: /記事への質問.*速さ優先 のコピー/u })
    ).toBeVisible();

    await page.reload();

    await expect(page).toHaveURL(/panel=aiSettings/u);
    await expect(page.getByRole("dialog", { name: "AI の設定" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /RSS の要約.*速さ優先/u })
    ).toBeVisible();

    const rss = page.getByRole("button", { name: "要約と翻訳の自動生成" });

    await expect(rss).toContainText("オフ");

    await click("要約と翻訳の自動生成");
    await page.getByLabel("デフォルトの AI 接続先").selectOption("mock");
    await page.getByLabel("紀行", { exact: true }).check();
    await page.getByLabel("今ある未読記事も対象にする").check();
    await click("設定を保存");

    await expect(rss).toContainText("フィード 1");

    await page
      .getByRole("dialog")
      .getByRole("button", { name: /閉じる/u })
      .click();
    await page.locator(".entry").last().click();

    await expect(page.locator(".later-brief")).toContainText("翻訳済み", {
      timeout: 18_000,
    });
    await expect(
      page.getByRole("button", { name: "保存を解除（S）" })
    ).toHaveCount(0);

    await page.keyboard.press("2");
    const line = page.locator(".translation").first();
    const original = page.locator("[data-paragraph]").first();

    await expect(line).toContainText("確認訳");

    const translatedText = await line.textContent();
    await click("記事の操作");
    await click("要約を再生成");

    await expect(page.getByRole("dialog")).toHaveCount(0);

    await expect(line).toHaveText(translatedText ?? "");
    await expect(page.locator(".later-brief")).toContainText("翻訳済み", {
      timeout: 18_000,
    });
    await expect(line).toHaveText(translatedText ?? "");

    // Select the same text as the source, but at a different offset in the translation.
    const source = await original.textContent();
    const quote = source?.slice(0, 4) ?? "";
    await line.evaluate((el, word) => {
      const text = el.firstChild;
      if (!text?.textContent || !word) {
        throw new Error("missing translated text");
      }
      const start = text.textContent.indexOf(word);
      window
        .getSelection()
        ?.setBaseAndExtent(text, start, text, start + word.length);
    }, quote);
    await page.keyboard.press("h");
    const dialog = page.getByRole("dialog");

    await expect(dialog.getByLabel("引用する訳文")).toHaveValue(quote);

    await dialog.getByLabel("注釈").fill("訳文の引用");
    await click("ハイライトを保存");

    await expect(line.locator("mark")).toHaveText(quote);
    await expect(original.locator("mark")).toHaveCount(0);

    await page.reload();

    await expect(page.locator("article.story")).toBeVisible();

    await page.keyboard.press("n");

    await expect(dialog).toContainText("訳文の引用");

    await dialog.locator(".quote").click();

    await expect(line.locator("mark")).toHaveText(quote);

    await context.setOffline(true);
    await page.keyboard.press("3");

    await expect(original.locator("mark")).toHaveText(quote);
    await expect(page.locator("article.story")).toContainText("確認訳");
  } finally {
    host.kill();
  }
});

test("a shared default can be created, edited, overridden and cleared", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await pair(page, data.toString().trim());
    const dialog = page.getByRole("dialog");
    const button = (name: RegExp) => dialog.getByRole("button", { name });
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    const model = dialog.getByRole("combobox", { name: "モデル", exact: true });
    const standard = button(/^デフォルト /u);
    await click("設定");
    await click("AI の設定");
    await standard.click();
    await click("新しいプロファイル");

    await expect(
      page.getByRole("combobox", { name: "モデル", exact: true })
    ).toBeDisabled();

    await page
      .getByRole("combobox", { name: "プロバイダー", exact: true })
      .selectOption("mock");
    await dialog.getByLabel("名前", { exact: true }).fill("日常用");
    await model.selectOption("mock-fast");
    await click("作成して選択");

    await expect(button(/^記事の翻訳 /u)).toContainText("デフォルト");
    await expect(button(/^RSS の要約 /u)).toContainText("デフォルト");
    await expect(button(/^記事の選別 /u)).not.toContainText("日常用");
    await expect(button(/^朝のブリーフィング /u)).not.toContainText("日常用");
    await expect(button(/^要約と翻訳の自動生成/u)).toContainText("オフ");

    await button(/^記事への質問 /u).click();
    await click("新しいプロファイル");

    await expect(
      page.getByRole("combobox", { name: "モデル", exact: true })
    ).toBeDisabled();

    await page
      .getByRole("combobox", { name: "プロバイダー", exact: true })
      .selectOption("mock");
    await dialog.getByLabel("名前", { exact: true }).fill("質問専用");
    await model.selectOption("mock-fast");
    await click("作成して選択");
    await standard.click();
    await click("デフォルトを編集");
    await model.selectOption("mock-long");
    await click("保存");

    await expect(button(/^記事の翻訳 /u)).not.toContainText("mock-long");
    await expect(button(/^記事への質問 /u)).toContainText("質問専用");

    await page.reload();

    await expect(page).toHaveURL(/panel=aiSettings/u);
    await expect(page.getByRole("dialog", { name: "AI の設定" })).toBeVisible();
    await expect(standard).toContainText("日常用");
    await expect(button(/^日常用 /u)).toContainText("mock-long");

    await standard.click();
    await click("指定しない");

    await expect(standard).toContainText("未設定");
    await expect(button(/^記事への質問 /u)).toContainText("質問専用");
  } finally {
    host.kill();
  }
});

test("browser default changes apply to new translations without mixing existing text", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs", "--decision"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await pair(page, data.toString().trim());
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    const choose = async (provider: string) => {
      await click("設定");
      await click("AI の設定");
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("この端末のデフォルト").selectOption(provider);
      await dialog.getByRole("button", { name: /閉じる/u }).click();
    };
    await choose("mock");
    await click("購読を追加");
    await page
      .getByLabel("サイトまたはフィードの URL")
      .fill("https://example.org/feed");
    await click("フィードを探す");
    await click("購読する");
    await page.locator(".entry").first().click();
    await page.keyboard.press("2");

    await expect(page.locator("article.story")).toContainText("確認訳");

    await choose("ollama-cloud");

    await expect(page.locator("article.story")).not.toContainText("確認訳");

    await click("翻訳と本文の表示（V）");

    await expect(page.getByText(/翻訳 · Ollama Cloud/u)).toBeVisible();
  } finally {
    host.kill();
  }
});

test("Clef is offered only for selection and never enables automatic saves by itself", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs", "--decision"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await pair(page, data.toString().trim());
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    await click("設定");
    const dialog = page.getByRole("dialog");

    await expect(dialog.getByText("要約と翻訳の自動生成")).toHaveCount(0);
    await expect(dialog.getByText("自動保存と要約")).toHaveCount(0);

    await click("AI の設定");
    const device = dialog.getByLabel("この端末のデフォルト");
    await device.selectOption("mock");
    await page.reload();

    await expect(page).toHaveURL(/panel=aiSettings/u);
    await expect(page.getByRole("dialog", { name: "AI の設定" })).toBeVisible();
    await expect(device).toHaveValue("mock");

    const selection = page.getByRole("button", { name: /記事の選別/u });
    await selection.click();

    await expect(page.getByText(/自動保存は停止中/u)).toBeVisible();

    await click("Clef で選別する Ollama Cloud");

    await expect(page.getByRole("combobox", { name: "モデル" })).toHaveValue(
      "clef-2:cloud"
    );

    await click("作成して選択");

    await expect(selection).toContainText("Clef 2");

    await page.getByRole("button", { name: /RSS の要約 /u }).click();

    await expect(page.getByRole("button", { name: /Clef 2/u })).toHaveCount(0);

    await click("AI の設定");
    await selection.click();

    await expect(page.getByText(/自動保存は停止中/u)).toBeVisible();

    await click("サーバー内で選別");

    await expect(selection).toContainText("サーバー内で選別");
  } finally {
    host.kill();
  }
});

test("subscribe from a saved page without losing its permalink, notes or full text", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await pair(page, data.toString().trim());
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    await click("購読を追加");
    await page.getByRole("tab", { name: "あとで読む" }).click();
    await page.getByLabel("記事の URL").fill("https://example.org/posts/0");
    await page.getByLabel("保存メモ（任意）").fill("次の旅");
    await click("あとで読むに追加");

    await expect(page.locator(".story h1")).toHaveText("朝の港");

    const id = new URL(page.url()).searchParams.get("item");
    await click("記事の操作");
    await click("このサイトを購読");

    await expect(page.getByRole("dialog")).toContainText("航海日誌");

    await click("購読する");

    await expect(page.locator(".entry")).toHaveCount(3);

    await page.getByRole("button", { name: /^記事のメモ/u }).click();

    await expect(page.getByRole("dialog")).toContainText("次の旅");

    await page
      .getByRole("dialog")
      .getByRole("button", { name: "閉じる", exact: true })
      .click();

    await expect(page.locator(".story")).toContainText(
      "出航の一時間前から雨。"
    );
    expect(new URL(page.url()).searchParams.get("item")).toBe(id);
  } finally {
    host.kill();
  }
});

test("opening an RSS excerpt loads the full story without adding it to read later", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs", "--excerpt"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true }).first();
    await pair(page, data.toString().trim());
    await button("購読を追加").click();
    await page
      .getByLabel("サイトまたはフィードの URL")
      .fill("https://example.org/feed");
    await button("フィードを探す").click();
    await button("購読する").click();

    await expect(page.locator(".entry")).toHaveCount(1);

    await page.setViewportSize({ width: 390, height: 840 });
    const expansions: string[] = [];
    page.on("request", (req) => {
      if (req.url().endsWith("/article-refresh")) {
        expansions.push(req.postDataJSON().action);
      }
    });
    await page.locator(".entry").click();
    const first = page.locator("[data-paragraph]").first();

    await expect(first).toHaveText("朝の港に着きました。");

    const y = await first.evaluate((el) => el.getBoundingClientRect().top);

    await expect(page.locator("article.story")).toContainText(
      "対岸に着きました。"
    );
    await expect(page.locator("[data-paragraph]").nth(2)).toHaveText(
      "航路の共有"
    );
    expect(await first.evaluate((el) => el.getBoundingClientRect().top)).toBe(
      y
    );

    await page.reload();

    await expect(page.locator("article.story")).toContainText(
      "対岸に着きました。"
    );
    expect(expansions).toEqual(["expand"]);
  } finally {
    host.kill();
  }
});

test("global assistant previews settings and registers a feed after confirmation", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await page.setViewportSize({ width: 1440, height: 900 });
    await pair(page, data.toString().trim());
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true }).first();
    await button("AI アシスタント").click();
    const input = page.getByPlaceholder("依頼や URL を入力");
    const send = async (q: string) => {
      await input.fill(q);
      await button("送信").click();
    };

    const web = button("Web 検索");

    await expect(web).toHaveAttribute("aria-pressed", "true");

    const center = () =>
      page.locator(".chat-input").evaluate((el) =>
        [...el.children].map((child) => {
          const box = child.getBoundingClientRect();
          return box.y + box.height / 2;
        })
      );
    await input.fill("未読の記事を探して");
    await page
      .locator("dialog[open]")
      .last()
      .evaluate(async (dialog) => {
        await Promise.all(
          dialog.getAnimations().map((animation) => animation.finished)
        );
      });
    const before = await center();

    expect(Math.max(...before) - Math.min(...before)).toBeLessThan(1);

    await web.click();

    await expect(web).toHaveAttribute("aria-pressed", "false");
    expect(await center()).toEqual(before);

    await page.route(
      "**/v1/agent",
      async (route) => {
        expect(route.request().postDataJSON().web).toBe(false);

        await route.fulfill({
          status: 400,
          json: { error: "入力を確認してください" },
        });
      },
      { times: 1 }
    );
    await button("送信").click();

    await expect(page.getByText("入力を確認してください")).toBeVisible();
    await expect(input).toHaveValue("未読の記事を探して");

    await web.click();

    const prompts: string[] = [];
    const questionTop = () =>
      page
        .locator(".chat-thread .question")
        .first()
        .evaluate((el) => el.getBoundingClientRect().top);
    let pendingTop: number | undefined;
    await page.route(
      "**/v1/agent",
      async (route) => {
        pendingTop = await questionTop();
        await route.continue();
      },
      { times: 1 }
    );
    page.on("request", (req) => {
      if (req.url().endsWith("/v1/agent") && req.method() === "POST") {
        prompts.push(req.postDataJSON().question);
      }
    });
    await button("朝のブリーフィングを 08:00 に変更して").click();

    await expect(button("実行する")).toBeVisible();
    await expect(input).toHaveValue("未読の記事を探して");
    expect(prompts).toEqual(["朝のブリーフィングを 08:00 に変更して"]);
    expect(await questionTop()).toEqual(pendingTop);

    await button("取り消す").click();

    await expect(page.getByText("取り消しました")).toBeVisible();

    await page.keyboard.press("Escape");
    await button("AI アシスタント").click();
    await send("最新の時刻表を調べて");

    await expect(page.locator(".web-topic")).toContainText("フェリー 時刻表");
    await expect(page.locator(".chat-thread .message").first()).toHaveText(
      "最新の時刻表を調べて"
    );

    await expect(page.locator(".web-sources a")).toHaveAttribute(
      "href",
      "https://example.org/guide"
    );
    await expect(page.locator(".web-sources a")).toContainText("航路案内");
    await expect(page).toHaveURL(/panel=agent.*thread=/u);
    expect(decodeURIComponent(page.url())).not.toContain("最新の時刻表");

    await page.reload();

    await expect(page.locator(".chat-thread .message").first()).toHaveText(
      "最新の時刻表を調べて"
    );
    expect(
      prompts.filter((text) => text === "最新の時刻表を調べて")
    ).toHaveLength(1);

    await send("朝のブリーフィングを 08:00 に変更して");

    await expect(page.getByText(/07:30.*→ 08:00/u)).toBeVisible();

    await button("取り消す").click();

    await expect(page.getByText("取り消しました")).toBeVisible();

    await send("いまの設定を教えて");

    await expect(page.getByText(/朝のブリーフィング　07:30/u)).toBeVisible();

    await send("https://example.org/feed を購読して");

    await expect(page.locator(".entry")).toHaveCount(0);
    await expect(button("実行する")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await button("実行する").click();

    await expect(page.getByText("実行済み")).toBeVisible();

    await send("未読の記事を探して");
    const results = page.locator(".article-results");
    const hit = results.locator(".result-open").first();

    await expect(hit).toBeVisible();

    const name = (await hit.locator("strong").textContent()) ?? "";
    const save = results.locator(".result-save").first();
    await save.click();

    await expect(save).toHaveAttribute("aria-pressed", "true");
    await expect(input).toBeVisible();

    await hit.click();

    await expect(
      page.getByRole("heading", { name, exact: true }).first()
    ).toBeVisible();

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();

    await expect(page.locator(".entry")).toHaveCount(3);
  } finally {
    host.kill();
  }
});

test("pasted public pages render a saveable source without changing the thread", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await page.setViewportSize({ width: 1440, height: 900 });
    await pair(page, data.toString().trim());
    await page
      .getByRole("button", { name: "AI アシスタント", exact: true })
      .first()
      .click();
    await page.setViewportSize({ width: 320, height: 780 });
    const input = page.getByPlaceholder("依頼や URL を入力");
    await input.fill("https://example.org/essay を読んで");
    await page.getByRole("button", { name: "送信", exact: true }).click();
    const card = page.locator(".web-sources");

    await expect(card).toContainText("参照ページ");
    await expect(card.locator("a")).toHaveAttribute(
      "href",
      "https://example.org/essay"
    );
    await expect(page.locator(".entry")).toHaveCount(0);

    await card.getByRole("button", { name: "あとで読むに追加" }).click();

    await expect(card.getByRole("button", { name: "保存済み" })).toBeDisabled();
    await expect(input).toBeVisible();
  } finally {
    host.kill();
  }
});

test("a rewind while the previous checkpoint is in flight survives reload without a conflict", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs", "--episode"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const release = new AbortController();
  const held = once(release.signal, "abort");
  const positions: number[] = [];
  try {
    const [data] = await once(host.stdout, "data");
    await page.route("https://example.org/show.mp3", (route) => route.abort());
    await page.route("**/v1/operations", async (route) => {
      const response = await route.fetch();
      const { operations } = route.request().postDataJSON();
      const checkpoint = operations.find(
        (row: { field: string }) => row.field === "played"
      );
      if (checkpoint) {
        positions.push(checkpoint.value);
        if (positions.length === 1) {
          await held;
        }
      }
      await route.fulfill({ response });
    });
    await pair(page, data.toString().trim());
    await page.locator(".entry").first().click();
    const audio = page.locator("audio");
    await audio.evaluate((el) => {
      Object.defineProperties(el, {
        readyState: { value: 4 },
        paused: { value: true, writable: true },
        seeking: { value: false },
        currentTime: { value: 0, writable: true },
      });
      if (el instanceof HTMLAudioElement) {
        el.play = () => {
          Object.assign(el, { paused: false });
          el.dispatchEvent(new Event("playing"));
          return Promise.resolve();
        };
      }
    });
    await page.locator(".listen-play").click();
    await audio.evaluate((el) => {
      Object.assign(el, { currentTime: 226 });
      el.dispatchEvent(new Event("timeupdate"));
    });

    await expect.poll(() => positions).toEqual([226]);

    await audio.evaluate((el) => {
      Object.assign(el, { currentTime: 46, paused: true });
      el.dispatchEvent(new Event("pause"));
    });

    await expect(page.locator(".entry").first()).toContainText("0:46 から再開");

    release.abort();

    await expect.poll(() => positions).toEqual([226, 46]);
    await expect(page.getByText(/未同期/u)).toHaveCount(0);

    await page.reload();

    await expect(page.locator(".listen-clock span").first()).toHaveText("0:46");
    await expect(page.getByText(/競合を確認/u)).toHaveCount(0);
  } finally {
    release.abort();
    host.kill();
  }
});

test("a reload follows the same host translation without restarting it", async ({
  page,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await pair(page, data.toString().trim());
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).first().click();
    await click("購読を追加");
    await page
      .getByLabel("サイトまたはフィードの URL")
      .fill("https://example.org/feed");
    await click("フィードを探す");
    await click("購読する");
    await page.locator(".entry").first().click();

    await expect(page.locator("article.story")).toContainText("明日の始発");

    const start = () =>
      page.waitForResponse(
        (response) =>
          response.url().endsWith("/translation-jobs") &&
          response.request().postDataJSON()?.action === "start"
      );
    const initial = start();
    await page.keyboard.press("2");
    const opened = await initial;
    const first = await opened.json();

    await expect(page).toHaveURL(/translation=bilingual/u);
    expect(first.id).toBeTruthy();
    expect(first.done).toBeLessThan(first.total);

    const restored = start();
    await page.reload();
    const reloaded = await restored;
    const second = await reloaded.json();

    expect(second.id).toBe(first.id);
    await expect(page.locator(".translation")).toHaveCount(first.total);

    await page.keyboard.press("3");

    await expect(page).toHaveURL(/translation=translated/u);

    await page.reload();

    await expect(page.locator('[data-translated="true"]')).toHaveCount(
      first.total
    );
  } finally {
    host.kill();
  }
});

test("vamp discovers models, keeps the key off the device and disconnects", async ({
  page,
  context,
}) => {
  const host = spawn(process.execPath, ["tests/host.mjs"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [data] = await once(host.stdout, "data");
    await pair(page, data.toString().trim());
    const click = (name: string | RegExp) =>
      page
        .getByRole("button", { name, exact: typeof name === "string" })
        .first()
        .click();
    await click("設定");
    await click("AI の設定");
    await click(/vamp/u);
    const input = page.getByLabel(/API キー$/u);

    await expect(input).toHaveAttribute("type", "password");

    await page.getByLabel(/推論 URL/u).fill("https://inference.example.com");
    await input.fill("fixture-only");
    await click("接続してモデルを取得");

    await expect(page.getByText(/モデルは 1 件/u)).toBeVisible();
    await expect(input).toHaveValue("");

    const stored = await context.storageState({ indexedDB: true });

    expect(JSON.stringify(stored)).not.toContain("fixture-only");

    await click("AI の設定");
    await click(/^デフォルト /u);
    await click("新しいプロファイル");
    await page
      .getByRole("combobox", { name: "プロバイダー", exact: true })
      .selectOption("vamp");
    await page
      .getByRole("combobox", { name: "モデル", exact: true })
      .selectOption("lab/team/chat");
    await click("デフォルト");
    await click("AI の設定");
    await click(/vamp/u);

    await expect(input).toHaveValue("");

    await click("接続を解除");
    await click("解除を確定");

    await expect(
      page.getByRole("button", { name: "接続してモデルを取得" })
    ).toBeDisabled();
    await expect(page.getByLabel(/推論 URL/u)).toHaveValue("");
  } finally {
    host.kill();
  }
});
