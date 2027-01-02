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

test("source shelf layout stays compact", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?data=worst&view=source&filter=s0");
  const header = page.locator(".library-list header h2");
  const buttons = page.locator(
    '.shelf button[title="コマンド"], .shelf button[aria-label="端末の管理"]'
  );

  await expect(header).toHaveAttribute("title", /^Science/u);
  await expect(buttons).toHaveCount(0);

  const rights = await page
    .locator(".shelf-row .key-hint")
    .evaluateAll((rects) =>
      rects.map((rect) => rect.getBoundingClientRect().right)
    );

  expect(rights.length).toBeGreaterThanOrEqual(2);
  expect(Math.max(...rights) - Math.min(...rights)).toBeLessThan(0.5);

  const aligned = await page
    .locator(".shelf-row small:has(+ .key-hint)")
    .evaluateAll(
      (els) =>
        els.length > 0 &&
        els.every((el) => {
          const hint = el.nextElementSibling;
          return Boolean(
            hint !== null &&
            hint.matches(".key-hint") &&
            el.getBoundingClientRect().right <=
              hint.getBoundingClientRect().left
          );
        })
    );

  expect(aligned).toBe(true);

  const checkLayout = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await boundaries(page);
    const metrics = await header.evaluate((el) => {
      const { top, height } = el.getBoundingClientRect();
      const style = getComputedStyle(el);

      return { top, height, lineHeight: Number(style.lineHeight.slice(0, -2)) };
    });

    expect(metrics.top).toBeGreaterThanOrEqual(8);
    expect(metrics.height).toBeLessThanOrEqual(metrics.lineHeight * 2 + 1);
  };

  await checkLayout(1440);
  await checkLayout(390);
});

for (const width of [320, 680, 1440, 2560]) {
  for (const mode of ["demo", "worst", "one", "empty", "huge"]) {
    test(`break-ui ${mode} ${width}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width > 1000 ? 950 : 760 });
      await page.goto(`/?data=${mode}`);

      await expect(page.locator(".workspace")).toBeVisible();

      const rows = page.locator(".entry");
      await (mode === "empty"
        ? expect(rows).toHaveCount(0)
        : expect(rows.first()).toBeVisible());
      if (mode === "one") {
        await expect(rows).toHaveCount(1);
      }
      if (mode === "huge") {
        expect(await rows.count()).toBeLessThan(30);
      }
      const heights = await rows.evaluateAll((items) =>
        items.map((item) => item.getBoundingClientRect().height)
      );

      expect(new Set(heights).size).toBeLessThanOrEqual(1);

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
      await page.evaluate(() => document.documentElement.classList.add("dark"));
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

test("podcast controls fit small screens and keep seek and chapter times", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/?data=podcast");
  await page.locator(".entry").first().click();
  const player = page.locator(".listen");

  await expect(player).toBeVisible();

  await boundaries(page);
  await page.locator("audio").evaluate((el) => {
    Object.defineProperty(el, "readyState", { value: 4 });
    Object.defineProperty(el, "currentTime", { value: 20, writable: true });
    if (el instanceof HTMLAudioElement) {
      el.play = () => Promise.resolve();
    }
  });
  const time = () =>
    page
      .locator("audio")
      .evaluate((el) => (el instanceof HTMLAudioElement ? el.currentTime : 0));
  await player.getByRole("button", { name: "30秒進む" }).click();

  expect(await time()).toBe(50);

  await player.getByRole("button", { name: "10秒戻る" }).click();

  expect(await time()).toBe(40);

  const previous = player.getByRole("button", { name: "前のチャプター" });
  const next = player.getByRole("button", { name: "次のチャプター" });
  const rail = player.locator(".chapter-nav");
  const counter = await rail
    .locator("small")
    .evaluate((el) => el.getBoundingClientRect().toJSON());
  const title = await rail
    .locator("small + span")
    .evaluate((el) => el.getBoundingClientRect().toJSON());

  expect(
    title.width > 0 &&
      (title.left - counter.right >= 12 || title.top - counter.bottom >= 2)
  ).toBe(true);

  const height = await rail.evaluate((el) => el.clientHeight);
  await previous.click();

  expect(await time()).toBe(0);
  await expect(previous).toBeDisabled();

  await next.click();
  await next.click();

  expect(await time()).toBe(70);
  await expect(next).toBeDisabled();
  expect(await rail.evaluate((el) => el.clientHeight)).toBe(height);

  await player.getByRole("button", { name: "チャプター一覧を開く" }).click();
  const list = player.locator(".chapters");

  await expect(list.locator('[aria-current="time"]')).toContainText("到着");

  await list.getByText("出発").click();
  await player.getByText("番組説明").click();
  await player.getByRole("button", { name: "00:40" }).click();

  expect(await time()).toBe(40);
  await expect(list.locator('[aria-current="time"]')).toContainText("乗り場");
  await expect(
    player.getByRole("link", { name: "https://example.org/port" })
  ).toHaveAttribute("href", "https://example.org/port");

  await boundaries(page);

  await expect(
    page
      .locator(".cue-actions")
      .last()
      .getByRole("button", { name: /ハイライト/u })
  ).toBeVisible();

  await page.locator("button.playback-time").last().click();

  expect(await time()).toBe(60);
  await expect(
    page.locator('button.playback-time[aria-current="time"]')
  ).toHaveText("1:00");

  await player.getByLabel("再生速度").selectOption("1.5");
  await page.getByRole("button", { name: "一覧に戻る" }).first().click();
  await page.locator(".entry").nth(1).click();
  const mini = page.getByRole("region", { name: "ミニプレーヤー" });

  await expect(mini).toBeVisible();
  expect(await time()).toBe(60);

  await mini.getByRole("button", { name: "10秒戻る" }).click();

  expect(await time()).toBe(50);

  await mini.locator(".mini-return").click();

  await expect(player).toBeVisible();
  await expect(mini).toHaveCount(0);
  await expect(player.getByLabel("再生速度")).toHaveValue("1.5");

  await page.setViewportSize({ width: 960, height: 740 });
  await boundaries(page);
});

for (const [button, field] of [
  ["ハイライトを追加", "注釈"],
  ["記事のメモ", "メモを書く"],
] as const) {
  test(`keep ${field} beside the article across folding`, async ({ page }) => {
    await page.setViewportSize({ width: 862, height: 806 });
    await page.goto("/?data=demo");
    await page.locator(".entry").first().click();
    const dialog = page.getByRole("dialog");
    await (button === "ハイライトを追加"
      ? page.keyboard.press("h")
      : page.locator(".tools").getByRole("button", { name: button }).click());
    const draft = dialog.getByLabel(field);
    await draft.fill("折りたたむ前のメモ");
    async function fold(width: number) {
      await page.setViewportSize({ width, height: 806 });

      await expect(draft).toHaveValue("折りたたむ前のメモ");
      await expect(page.locator("dialog:modal")).toHaveCount(
        width === 390 ? 1 : 0
      );

      if (width >= 680) {
        const reader = await page.locator(".reader").boundingBox();
        const side = await dialog.boundingBox();

        expect((reader?.x ?? 0) + (reader?.width ?? 0)).toBeLessThanOrEqual(
          (side?.x ?? 0) + 1
        );
      }
      await boundaries(page);
    }
    await fold(862);
    await fold(390);
    await fold(680);
    await fold(1440);
    await dialog.getByRole("button", { name: "閉じる" }).click();

    await expect(dialog).toBeHidden();
  });
}

test("URL share sends just the original permalink and copies on desktop", async ({
  page,
}) => {
  await page.goto("/?data=demo");
  await page.locator(".entry").first().click();
  const share = page.getByRole("button", { name: "URL を共有" });
  const url = await page
    .getByRole("link", { name: "原文を開く" })
    .getAttribute("href");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (data: ShareData) => {
        document.body.dataset.shared = JSON.stringify(data);
      },
    });
  });
  await share.click();

  await expect(page.locator("body")).toHaveAttribute(
    "data-shared",
    JSON.stringify({ url })
  );

  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", { value: undefined });
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (text: string) => {
          document.body.dataset.copied = text;
        },
      },
    });
  });
  await share.click();

  await expect(page.locator("body")).toHaveAttribute("data-copied", url ?? "");
});

test("swipe a headline to read or save without opening it or blocking scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 820 });
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.goto("/?data=demo");
  const row = page.locator(".entry").first();
  const saved = row.locator('[aria-label="保存済み"]');

  await expect(row).toBeVisible();

  const unread = await row.getAttribute("data-unread");
  const before = await saved.count();
  const box = await row.boundingBox();
  if (!box) {
    throw new Error("No headline");
  }
  const y = Math.round(box.y + box.height / 2);
  const touch = (
    type: "touchStart" | "touchMove" | "touchCancel" | "touchEnd",
    x?: number,
    top = y
  ) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: top }],
    });
  const drag = async (end: number) => {
    await touch("touchStart", 190);
    await touch("touchMove", end);
  };

  await drag(220);
  await touch("touchEnd");
  await drag(60);
  await touch("touchCancel");

  await expect(row).toHaveAttribute("data-unread", String(unread));
  await expect(saved).toHaveCount(before);

  await drag(315);

  await expect(page.locator('.swipe-entry[data-drag="ready"]')).toHaveCount(1);

  await touch("touchEnd");

  await expect(row).toHaveAttribute("data-unread", String(unread !== "true"));

  await drag(60);
  await touch("touchEnd");

  await expect(saved).toHaveCount(1 - before);

  await drag(315);
  await touch("touchEnd");
  await drag(60);
  await touch("touchEnd");

  await expect(row).toHaveAttribute("data-unread", String(unread));
  await expect(saved).toHaveCount(before);
  await expect(row).toBeVisible();

  const after = await row.boundingBox();

  expect(after?.height).toBe(box.height);

  await touch("touchStart", 190, 600);
  await touch("touchMove", 205, 425);
  await touch("touchMove", 214, 325);
  await touch("touchEnd");

  await expect
    .poll(() => page.locator(".list-scroll").evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
});

test("podcast discovery and issue rows work from the entire preview", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 870 });
  await page.goto("/?data=demo");
  await page
    .locator(".shelf")
    .getByText("ポッドキャスト", { exact: true })
    .click();

  await expect(page.getByText("エピソードはまだありません")).toBeVisible();

  await page.getByRole("button", { name: "番組を探す" }).click();

  await expect(page.getByLabel("番組名")).toBeVisible();

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "すべての号" }).click();
  const row = page.locator(".issue-preview").first();

  await expect(row.locator("strong")).toContainText("フィヨルド");

  await page.setViewportSize({ width: 320, height: 740 });
  await boundaries(page);
  await row.locator(".result-image").click();

  await expect(page.locator(".library-list h2")).toContainText("フィヨルド");
  await expect(page.locator(".entry").first()).toBeVisible();
});

test("shared posts keep the cited author and both texts together across folds", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 814 });
  await page.goto("/?data=quote");
  await page.locator(".entry").first().click();
  const post = page.locator(".post-quote");

  await expect(
    post.getByRole("link", { name: /Ferry Office.*@harbour/u })
  ).toHaveAttribute("href", "https://x.com/i/status/456");

  const translated = post.locator(".translation");
  const selectTime = () =>
    translated.evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.childNodes[0], 0);
      range.setEnd(el.childNodes[0], 3);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    });

  await expect(translated).toContainText("朝8時");

  await selectTime();
  await page.getByRole("button", { name: "AIに質問", exact: true }).click();
  const excerpt = page.locator(".chat-source blockquote");

  await expect(excerpt).toHaveText("朝8時");
  await expect(excerpt).toBeInViewport();
  await expect(
    page.getByRole("textbox", { name: "質問", exact: true })
  ).toHaveValue("");

  await page.setViewportSize({ width: 1440, height: 850 });

  await expect(excerpt).toHaveText("朝8時");

  await page.keyboard.press("Escape");
  await selectTime();
  await page.locator(".selection-highlight").click();

  await expect(translated.locator("mark")).toHaveText("朝8時");

  await page.setViewportSize({ width: 1440, height: 850 });
  await page.getByRole("button", { name: "記事のメモ" }).click();
  await page.locator(".memo-filter").getByText("ハイライト").click();

  await expect(page.locator(".memo-stream")).toContainText("朝8時");

  await boundaries(page);
});

test("interview follows the playing cue until the reader takes over", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://example.org/interview.wav", (route) =>
    route.abort()
  );
  await page.goto("/?data=interview&item=a0");
  await page.getByRole("button", { name: "本文だけを表示" }).first().click();
  const audio = page.locator("audio");
  const paper = page.locator(".paper");
  const range = page.locator(".listen input");
  const number = page.locator(".chapter-nav small");
  const current = page.locator('.cue-actions [aria-current="time"]');
  const resume = page.getByRole("button", { name: "再生位置に戻る" });
  const tick = (second: number) =>
    audio.evaluate((el, position) => {
      if (el instanceof HTMLAudioElement) {
        el.currentTime = position;
        el.dispatchEvent(new Event("timeupdate"));
      }
    }, second);
  await audio.evaluate((el) => {
    Object.defineProperties(el, {
      readyState: { value: 4 },
      paused: { value: false },
      currentTime: { value: 300, writable: true },
    });
    if (el instanceof HTMLAudioElement) {
      el.play = () => Promise.resolve();
    }
  });
  await page.locator(".listen-play").click();

  await expect(number).toHaveText("2 / 18");
  await expect(current).toBeInViewport();
  await expect(current).toHaveText("5:00");
  await expect(current).toHaveCSS("padding-inline-start", "12px");
  await expect(current).toHaveCSS("padding-inline-end", "12px");
  await expect(page.locator('[data-paragraph="5"] .cue-speaker')).toHaveText(
    "Alex Lee"
  );
  await expect(page.locator('[data-paragraph="5"]')).toHaveText(
    /^Alex Lee　6区間/u
  );

  const top = await range.evaluate((e) => e.getBoundingClientRect().top);
  await tick(4210);

  await expect(number).toHaveText("15 / 18");
  await expect(current).toHaveText("1:10:00");
  await expect(current).toBeInViewport();
  expect(
    await range.evaluate((e) => e.getBoundingClientRect().top)
  ).toBeCloseTo(top);

  await page.mouse.move(980, 380);
  await page.mouse.wheel(0, -640);

  await expect(resume).toBeVisible();
  await expect(current).not.toBeInViewport();

  const manual = await paper.evaluate((e) => e.scrollTop);
  await tick(3910);

  await expect(current).toHaveText("1:05:00");
  expect(await paper.evaluate((e) => e.scrollTop)).toBe(manual);

  await resume.click();

  await expect(current).toBeInViewport();
  await expect(resume).toHaveCount(0);

  await page.setViewportSize({ width: 320, height: 740 });

  await expect(current).toBeInViewport();

  await page.getByRole("button", { name: "プレーヤーへ" }).click();

  await expect(range).toBeInViewport();
  await expect(resume).toBeVisible();

  await boundaries(page);

  expect(await number.evaluate((e) => e.clientHeight)).toBeLessThan(30);

  await resume.click();

  await expect(current).toBeInViewport();
});
