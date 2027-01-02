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
  const query = page.getByRole("combobox", { name: "コマンドを検索" });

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

test("select updates its value, disables the second field and insets the arrow", async ({
  page,
}) => {
  await show(page, "controls-select--standard");
  const select = page.getByRole("combobox", { name: "表示テーマ" });

  await select.selectOption("dark");

  await expect(select).toHaveValue("dark");

  await expect(page.getByRole("combobox", { name: "通知頻度" })).toBeDisabled();

  const field = page.locator(".select-field").first();
  const arrow = field.locator("svg");

  await expect(arrow).toBeVisible();

  const selectBox = await field.locator("select").boundingBox();
  const arrowBox = await arrow.boundingBox();

  expect(selectBox).not.toBeNull();
  expect(arrowBox).not.toBeNull();

  if (!selectBox || !arrowBox) {
    throw new Error("select bounds unavailable");
  }
  const inset = selectBox.x + selectBox.width - (arrowBox.x + arrowBox.width);

  expect(inset).toBeGreaterThanOrEqual(10);
});

for (const width of [390, 1440]) {
  test(`pair button stays put during retry at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await show(page, "screens-pairform--try-registration");
    await page.getByRole("button", { name: "次へ", exact: true }).click();
    await page.getByLabel("ワンタイムコード").fill("0123456789abcdef");
    const button = page.locator('.pair button[type="submit"]');
    const y = () => button.evaluate((el) => el.getBoundingClientRect().y);
    const start = await y();
    await button.click();

    await expect(button).toBeDisabled();
    expect(await y()).toBe(start);
    await expect(page.getByRole("alert")).toContainText("ワンタイムコード");
    expect(await y()).toBe(start);
  });
}

test("translate, ask about the original paragraph and expand citations", async ({
  page,
}) => {
  await show(page, "screens-workspace--bilingual");
  const original = page.locator("[data-paragraph]").first();

  await expect(original).toContainText("Norway");

  await page.keyboard.press("2");

  await expect(page.locator(".translation").first()).toContainText(
    "ノルウェー"
  );

  await page.keyboard.press("3");

  await expect(original).toContainText("ノルウェー");

  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog");

  await expect(dialog.locator("blockquote")).toContainText("Norway");

  await page.keyboard.press("Escape");
  await original.selectText();
  await page.locator(".selection-menu").getByText("AIに質問").click();

  await expect(dialog.locator("blockquote")).toContainText("ノルウェー");
  await expect(dialog.locator(".question")).toHaveCount(0);

  await dialog.locator("textarea").fill("書きかけの質問");
  await dialog.getByRole("button", { name: "ここはどういう意味？" }).click();

  await expect(dialog.locator(".question")).toHaveText("ここはどういう意味？");
  await expect(dialog.locator("textarea")).toHaveValue("書きかけの質問");

  await expect(dialog.locator(".question details")).toHaveCount(0);
  await expect(dialog.locator(".answer details")).not.toHaveAttribute("open");

  await dialog.getByText("出典 2 件").click();

  await expect(dialog.locator(".reference")).toHaveCount(2);
});

test.describe("foldable reader", () => {
  test.use({ hasTouch: true, viewport: { width: 750, height: 720 } });

  test("keeps equal rows with full preview lines beside the thumbnail", async ({
    page,
  }) => {
    await show(page, "screens-workspace--podcast");
    const story = page.locator(".entry").nth(1);

    await expect(story.locator(".summary")).toHaveText(
      "3人で収録した15分の会話から、沈黙の長さだけが違う2つの音源を作った。"
    );
    await expect(page.locator(".library-list h2")).toHaveText("すべての記事");
    await expect(page.locator(".tools")).not.toContainText("サンプル");
    await expect(page.locator(".tools .unread-mark")).toBeVisible();

    const timestamp = story.locator("time");
    const point = await timestamp.boundingBox();
    await page.getByRole("button", { name: "既読にする（M）" }).click();

    await expect(
      page.getByRole("button", { name: "未読に戻す（M）" })
    ).toBeVisible();
    expect(await timestamp.boundingBox()).toStrictEqual(point);

    const clipped = await page
      .locator(".library-list h2, .entry strong, .tools")
      .evaluateAll((elements) =>
        elements
          .filter(
            (el) =>
              el.scrollWidth > el.clientWidth + 1 ||
              el.scrollHeight > el.clientHeight + 1
          )
          .map((el) => el.className)
      );

    expect(clipped).toStrictEqual([]);

    const metrics = await page.locator(".entry").evaluateAll((rows) =>
      rows.map((row) => {
        const box = row.getBoundingClientRect();
        const preview = row.querySelector(".summary");
        const height = preview?.getBoundingClientRect().height ?? 0;
        const line = preview
          ? Number(getComputedStyle(preview).lineHeight.replace("px", ""))
          : 1;
        return {
          height: box.height,
          lines: height / line,
          fits: height <= (preview?.parentElement?.clientHeight ?? 0) + 1,
        };
      })
    );

    expect(new Set(metrics.map((m) => m.height)).size).toBe(1);

    for (const m of metrics) {
      expect(m.fits).toBe(true);
      expect(m.lines).toBeCloseTo(Math.round(m.lines), 1);
      expect(m.lines).toBeLessThanOrEqual(2.05);
    }

    const gutters = await page.locator(".paper").evaluate((el) => {
      const { right } = el.getBoundingClientRect();
      return [".story", ".hero"].map(
        (selector) =>
          right -
          (el.querySelector(selector)?.getBoundingClientRect().right ?? right)
      );
    });

    expect(gutters[0]).toBeGreaterThanOrEqual(24);
    expect(gutters[1]).toBeGreaterThanOrEqual(16);

    const more = page.getByRole("button", { name: "似た記事をもっと読みたい" });
    await more.click();
    await page.locator(".entry").first().click();
    await story.click();

    await expect(more).toHaveAttribute("aria-pressed", "true");

    await more.click();

    await expect(more).toHaveAttribute("aria-pressed", "false");
  });

  test("chooses translation from the toolbar without moving it", async ({
    page,
  }) => {
    await show(page, "screens-workspace--bilingual");
    const translation = page.getByRole("button", { name: "翻訳と本文の表示" });
    const start = await translation.boundingBox();
    await translation.click();
    await page.keyboard.press("Escape");

    await expect(page.locator(".translation-menu")).toHaveCount(0);
    await expect(translation).toBeVisible();

    await translation.click();
    const menu = page.locator(".translation-menu");

    await expect(menu).toContainText("外部に送信されません");

    await menu.getByText("原文と日本語を並べる").click();

    await expect(page.locator(".translation").first()).toContainText(
      "ノルウェー"
    );
    await expect(menu).toHaveCount(0);
    expect(await translation.boundingBox()).toStrictEqual(start);

    await translation.click();
    await menu.getByText("日本語だけで読む").click();

    await expect(page.locator("[data-paragraph]").first()).toContainText(
      "ノルウェー"
    );

    await translation.click();
    await menu.getByText("この段落だけ翻訳").click();

    await expect(page.locator(".translation")).toHaveCount(1);

    await translation.click();
    await menu.getByText("原文で読む").focus();
    await page.keyboard.press("1");

    await expect(menu).toHaveCount(0);
    await expect(page.locator(".translation")).toHaveCount(0);
  });
});

test("read later starts with questions, advances, and accepts a link", async ({
  page,
}) => {
  await page.setViewportSize({ width: 750, height: 720 });
  await show(page, "screens-workspace--later");
  const heading = page.locator(".story h1");

  await expect(heading).toContainText("フィヨルド");

  await page.getByText("要点と質問").click();
  await page.getByText("始発は何時になりましたか？").click();

  const dialog = page.getByRole("dialog");

  await expect(dialog.locator(".answer")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });

  await expect(dialog.locator(".question")).toHaveText([
    "始発は何時になりましたか？",
  ]);
  await expect(dialog.locator("textarea")).toHaveValue("");

  await page.setViewportSize({ width: 750, height: 720 });

  await page.keyboard.press("Escape");
  await page.keyboard.press("e");

  await expect(heading).toContainText("ポッドキャスト");
  await expect(page.locator(".entry")).toHaveCount(2);

  await page.getByRole("button", { name: "自動保存と要約" }).click();

  await expect(page.getByRole("dialog")).toContainText(
    "デモでは外部に送信されません"
  );

  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await page
    .getByRole("button", { name: "あとで読むに追加", exact: true })
    .click();

  await expect(heading).toContainText("フィヨルド");
  await expect(page.locator(".entry")).toHaveCount(3);
});

test("a narrow queue keeps the finish action above the next headline", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await show(page, "screens-workspace--later");
  const finish = page.locator(".finish-later");

  await finish.scrollIntoViewIfNeeded();
  const row = await finish.locator("span").first().boundingBox();
  const next = await finish.locator("strong").boundingBox();

  expect(row?.height).toBeLessThan(36);
  expect(next?.y).toBeGreaterThan(row?.y ?? 0);

  await finish.click();

  await expect(page.locator(".story h1")).toContainText("ポッドキャスト");

  await page.locator(".finish-later").click();

  await expect(page.locator(".finish-later")).toContainText("読み終える");

  await page.locator(".finish-later").click();

  await expect(page.locator(".entry")).toHaveCount(0);
});

test("a selection spanning markup remains readable on a narrow display", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 760 });
  await show(page, "screens-workspace--standard");
  const first = page.locator("[data-paragraph]").first();
  await first.selectText();
  await page.keyboard.press("h");
  const dialog = page.getByRole("dialog");
  const quote = dialog.getByLabel("引用する原文");
  const original = await quote.inputValue();
  await quote.fill(original.slice(0, 15));
  await dialog.getByLabel("注釈").fill("港の位置");
  await dialog.getByRole("button", { name: "ハイライトを保存" }).click();

  await expect(first.locator("mark")).toHaveText(original.slice(0, 15));

  await first.scrollIntoViewIfNeeded();
  await page.setViewportSize({ width: 320, height: 650 });
  await first.selectText();
  await page.keyboard.press("h");

  await expect(quote).toHaveValue(original);
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBeLessThanOrEqual(1);
  expect(errors).toHaveLength(0);
});

test("AI settings keep all uses and automation reachable on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await show(page, "screens-workspace--ai-settings");
  const dialog = page.getByRole("dialog");
  const action = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const overflow = () =>
    dialog.evaluate((el) =>
      [el, ...el.querySelectorAll(".sheet, .row, label, select")].some(
        (node) => node.scrollWidth > node.clientWidth + 1
      )
    );

  await expect(dialog).toHaveAccessibleName("AI の設定");

  const uses = dialog
    .locator(".ai-task:not(.ai-automation)")
    .filter({ hasNotText: /^vamp/u });

  await expect(uses).toHaveCount(9);
  expect(await overflow()).toBe(false);

  await dialog.getByRole("button", { name: /^vamp/u }).click();

  await expect(dialog).toHaveAccessibleName("vamp の接続");
  await expect(dialog.getByLabel("API キー")).toHaveAttribute(
    "type",
    "password"
  );
  expect(await overflow()).toBe(false);

  await action("AI の設定").click();
  await action("要約と翻訳の自動生成").click();
  await dialog.getByLabel("AI 接続先").selectOption({ index: 1 });

  expect(await overflow()).toBe(false);

  await action("AI の設定").click();

  await expect(action("要約と翻訳の自動生成")).toContainText("オフ");

  await action("自動保存と要約").click();
  await dialog.getByLabel("RSS の新着から自動で追加").selectOption("80");
  await action("設定を保存").click();

  await expect(action("自動保存と要約")).toContainText("80 点以上");

  await dialog.getByRole("button", { name: /記事への質問/u }).click();
  await action("新しいプロファイル").click();
  await dialog.getByLabel("名前", { exact: true }).fill("記事を読む");
  const model = dialog.getByRole("combobox", { name: "モデル", exact: true });

  await expect(model).toBeDisabled();
  expect(await overflow()).toBe(false);

  await dialog
    .getByRole("combobox", { name: "プロバイダー", exact: true })
    .selectOption("回答例");
  await model.selectOption("*");
  await dialog.getByLabel("モデル ID").fill("model-name-".repeat(6));
  await action("作成して選択").click();

  await expect(
    dialog.getByRole("button", { name: /記事への質問/u })
  ).toContainText("記事を読む");
  expect(await overflow()).toBe(false);
});

test("translation profiles pin December Flash, expose none, and restrict PLaMo to translation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await show(page, "screens-workspace--ai-settings&args=mode:worst");
  const dialog = page.getByRole("dialog");
  const add = async (usage: RegExp) => {
    await dialog.getByRole("button", { name: usage }).click();
    await dialog
      .getByRole("button", { name: "新しいプロファイル", exact: true })
      .click();
  };
  const field = (name: string) =>
    dialog.getByRole("combobox", { name, exact: true });
  await add(/^記事の翻訳/u);
  await field("プロバイダー").selectOption("ollama-cloud");
  await field("モデル").selectOption("deepseek-v4.1-flash:1214-cloud");

  await expect(field("思考レベル")).toHaveValue("none");

  await field("思考レベル").selectOption("high");
  await field("プロバイダー").selectOption("plamo");

  await expect(field("思考レベル")).toHaveCount(0);

  await field("モデル").selectOption("plamo-3.0-translate");
  await dialog.getByLabel("名前", { exact: true }).fill("英語記事の日本語訳");
  await dialog.getByRole("button", { name: "作成して選択" }).click();

  await expect(
    dialog.getByRole("button", { name: /^記事の翻訳/u })
  ).toContainText("英語記事の日本語訳");

  await add(/^記事への質問/u);

  await expect(
    field("プロバイダー").locator('option[value="plamo"]')
  ).toHaveCount(0);
});

for (const width of [320, 1440]) {
  test(`article code is copied verbatim and stays single in parallel reading at ${width}`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width, height: 850 });
    await show(page, "screens-workspace--code");
    const code = page.locator("pre[data-paragraph='1']");
    const long = page.locator("pre[data-paragraph='3']");

    await expect(code).toContainText("def next_ferry");

    const keyword = code.locator("[data-syntax='0']").first();
    const name = code.locator("[data-syntax='1']").first();

    await expect(keyword).toHaveText("def");
    await expect(name).toHaveText("next_ferry");

    const day = await keyword.evaluate((node) => getComputedStyle(node).color);
    const functionColor = await name.evaluate(
      (node) => getComputedStyle(node).color
    );

    expect(day).not.toBe(functionColor);

    const source = await code.textContent();

    expect(source).toContain("\n            return time\n\n    return None");

    const next = page.locator("[data-paragraph='2']");
    const initial = await next.boundingBox();
    await page.getByRole("button", { name: "コードをコピー" }).first().click();

    await expect(
      page.getByRole("button", { name: "コピーしました" })
    ).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      source
    );
    expect(await next.boundingBox()).toEqual(initial);

    await page.keyboard.press("2");

    await expect(page.locator(".translation").first()).toContainText(
      "出航時刻を順番に"
    );
    await expect(page.locator(".article-code")).toHaveCount(2);
    await expect(page.locator(".article-code .translation")).toHaveCount(0);

    await page.keyboard.press("3");

    await expect(next).toContainText("最終便の後");
    await expect(code).toHaveAttribute("data-translated", "false");
    expect(await code.textContent()).toBe(source);

    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
      document.documentElement.classList.add("dark");
    });

    await expect(keyword).not.toHaveCSS("color", day);
    expect(await code.textContent()).toBe(source);
    expect(
      await long.evaluate((block) => {
        block.scrollLeft = 120;
        return (
          block.scrollLeft > 0 &&
          block.getBoundingClientRect().right <= window.innerWidth
        );
      })
    ).toBe(true);
  });
}

for (const width of [320, 1440]) {
  test(`reader headings retain their rank in all reading modes at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    await show(page, "screens-workspace--sections");
    const first = page.locator('[data-paragraph="1"]');
    const second = page.locator('[data-paragraph="3"]');

    const caption = page.getByText("港を出る朝の便");

    await expect(caption).toBeVisible();
    await expect(page.locator(".story .hero")).toHaveCount(0);
    await expect(page.locator(".reader-photo img")).toHaveAttribute(
      "alt",
      "朝のフェリー"
    );

    const subtitles = page.locator(".reader-details").first();

    await expect(subtitles.getByText("0:07")).toBeHidden();

    await subtitles.locator("summary").click();

    await expect(subtitles.getByText("0:07")).toBeVisible();

    await subtitles.locator("summary").click();

    await expect(first).toHaveRole("heading");
    await expect(second).toHaveRole("heading");

    const sizes = await page
      .locator(".passage > [data-paragraph]")
      .evaluateAll((items) =>
        items.map((node) =>
          Number(getComputedStyle(node).fontSize.replace("px", ""))
        )
      );

    expect(sizes[1]).toBeGreaterThan(sizes[3]);
    expect(sizes[3]).toBeGreaterThan(sizes[0]);

    await page.keyboard.press("2");

    await expect(page.locator("h2.translation").first()).toHaveText(
      "朝のフェリー"
    );
    await expect(page.locator("h3.translation")).toHaveText("乗り場までの道順");
    await expect(first).toHaveText("The morning ferry");

    await page.keyboard.press("3");

    await expect(first).toHaveText("朝のフェリー");
    await expect(page.locator('h3[data-paragraph="3"]')).toHaveText(
      "乗り場までの道順"
    );

    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });

    expect(
      await first.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
    ).toBe(true);
  });
}

for (const width of [320, 1440]) {
  test(`save memo and playback positions stay readable at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 820 });
    await show(page, "screens-workspace--video");

    await page.getByRole("button", { name: /^記事のメモ/u }).click();

    await expect(page.locator(".memo-stream")).toContainText("来月のダイヤ");

    await page.getByRole("button", { name: "閉じる", exact: true }).click();

    await expect(
      page.getByRole("link", { name: "1:23 から再生" })
    ).toHaveAttribute("href", /t=83s/u);
    await expect(page.locator(".story")).toContainText("書き起こし · 公開字幕");
    expect(
      await page
        .locator(".story")
        .evaluate((e) => e.scrollWidth <= e.clientWidth + 1)
    ).toBe(true);
  });
}
