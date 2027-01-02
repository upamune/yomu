import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { QRCodeSVG } from "qrcode.react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const example = "0123456789ABCDEF";
const grouped = "0123 4567 89AB CDEF";

async function camera(page: Page, data = "") {
  const svg = data
    ? renderToStaticMarkup(
        createElement(QRCodeSVG, {
          value: data,
          size: 400,
          marginSize: 4,
          xmlns: "http://www.w3.org/2000/svg",
        })
      )
    : "";
  await page.addInitScript((text) => {
    navigator.mediaDevices.getUserMedia = async () => {
      let image: HTMLImageElement | null = null;
      if (text) {
        image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
        await image.decode();
      }
      const canvas = document.createElement("canvas");
      canvas.width = 600;
      canvas.height = 420;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("canvas unavailable");
      }
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 600, 420);
      const stream = canvas.captureStream(12);
      document.body.dataset.scanning = "yes";
      const timer = window.setInterval(() => {
        if (!stream.active) {
          document.body.dataset.stopped = "yes";
          window.clearInterval(timer);
          return;
        }
        if (image) {
          ctx.drawImage(image, 100, 10);
        }
      }, 80);
      return stream;
    };
  }, svg);
}

async function advance(page: Page) {
  await page.getByRole("button", { name: "次へ", exact: true }).click();

  await expect(page.getByLabel("ワンタイムコード")).toBeVisible();
}

test("register with one editable field, native paste and compact submission", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const name = page.getByLabel("端末名", { exact: true });

  await expect(name).toHaveValue("Web");

  await name.fill("  テスト端末  ");
  await advance(page);
  const field = page.getByLabel("ワンタイムコード");
  await field.pressSequentially("0123456789abcdef");

  await expect(field).toHaveValue(grouped);

  await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 5));
  await field.press("Backspace");
  await field.press("3");

  await expect(field).toHaveValue(grouped);

  const paste = async (text: string) => {
    await field.fill("");
    await page.evaluate((value) => navigator.clipboard.writeText(value), text);
    await field.press("ControlOrMeta+v");

    await expect(field).toHaveValue(grouped);
  };
  await paste(example);
  await paste(grouped);
  await paste("０１２３-４５６７ 89ab\ncdef");
  await page.route("**/v1/pair", (route) =>
    route.fulfill({ status: 401, json: { error: "期限切れ" } })
  );
  const next = page.waitForRequest("**/v1/pair");
  await page.getByRole("button", { name: "ライブラリを開く" }).click();

  const request = await next;

  expect(request.postDataJSON()).toMatchObject({
    name: "テスト端末",
    code: example,
  });
  await expect(page.getByRole("alert")).toHaveText("期限切れ");
});

test("name step gates input, whitespace cannot advance and Enter opens alternatives", async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => {
      document.body.dataset.camera = "yes";
      return Promise.reject(new Error("unexpected camera"));
    };
  });
  let requests = 0;
  await page.route("**/v1/pair", (route) => {
    requests += 1;
    return route.abort();
  });
  await page.goto("/");
  const name = page.getByLabel("端末名", { exact: true });
  const next = page.getByRole("button", { name: "次へ", exact: true });

  await expect(name).toHaveValue("Web");
  await expect(page.getByLabel("ワンタイムコード")).not.toBeVisible();
  await expect(page.locator("body")).not.toHaveAttribute("data-camera", "yes");

  await name.fill("   ");

  await expect(next).toBeDisabled();

  await name.press("Enter");

  await expect(page.getByLabel("ワンタイムコード")).not.toBeVisible();
  await expect(name).toBeVisible();

  await name.fill("リビング");
  await name.press("Enter");
  const field = page.getByLabel("ワンタイムコード");

  await expect(field).toBeVisible();
  await expect(name).not.toBeVisible();

  await field.fill(example);

  await expect(page.locator("body")).not.toHaveAttribute("data-camera", "yes");
  expect(requests).toBe(0);
});

test("going back to edit the name keeps the typed code", async ({ page }) => {
  let requests = 0;
  await page.route("**/v1/pair", (route) => {
    requests += 1;
    return route.fulfill({ status: 401, json: { error: "期限切れ" } });
  });
  await page.goto("/");
  await advance(page);
  const field = page.getByLabel("ワンタイムコード");
  await field.fill(grouped);
  await page.getByRole("button", { name: "端末名を変更", exact: true }).click();
  const name = page.getByLabel("端末名", { exact: true });

  await expect(name).toBeVisible();
  await expect(field).not.toBeVisible();
  await expect(name).toHaveValue("Web");

  await name.fill("  寝室  ");
  await page.getByRole("button", { name: "次へ", exact: true }).click();

  await expect(field).toHaveValue(grouped);
  expect(requests).toBe(0);

  const next = page.waitForRequest("**/v1/pair");
  await page.getByRole("button", { name: "ライブラリを開く" }).click();
  const request = await next;

  expect(request.postDataJSON()).toMatchObject({ name: "寝室", code: example });
  await expect(page.getByRole("alert")).toHaveText("期限切れ");
  expect(requests).toBe(1);
});

test("changing the name while scanning stops the camera", async ({ page }) => {
  await camera(page);
  await page.goto("/");
  await advance(page);
  await page.getByRole("button", { name: "QR コードを読み取る" }).click();

  await expect(page.locator("body")).toHaveAttribute("data-scanning", "yes");

  await page.getByRole("button", { name: "端末名を変更", exact: true }).click();

  await expect(page.locator("body")).toHaveAttribute("data-stopped", "yes");
  await expect(page.getByLabel("ワンタイムコード")).not.toBeVisible();
});

test("the camera decodes a QR locally, stops and waits for confirmation", async ({
  page,
}) => {
  await camera(page, example);
  await page.goto("/");
  await advance(page);
  await page.getByRole("button", { name: "QR コードを読み取る" }).click();

  await expect(page.getByLabel("ワンタイムコード")).toHaveValue(grouped);
  await expect(page.locator("body")).toHaveAttribute("data-stopped", "yes");
  await expect(
    page.getByRole("button", { name: "ライブラリを開く" })
  ).toBeEnabled();
  await expect(page).not.toHaveURL(new RegExp(example, "u"));
});

test("unrelated QR payloads stay out of the registration form", async ({
  page,
}) => {
  await camera(page, "https://example.org/");
  await page.goto("/");
  await advance(page);
  await page.getByRole("button", { name: "QR コードを読み取る" }).click();

  await expect(page.getByRole("alert")).toContainText("登録用 QR");
  await expect(page.getByLabel("ワンタイムコード")).toHaveValue("");
  await expect(page.locator("body")).toHaveAttribute("data-stopped", "yes");
});

test("manual pairing still works with no camera permission", async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new Error("denied"));
  });
  await page.goto("/");
  await advance(page);
  await page.getByRole("button", { name: "QR コードを読み取る" }).click();

  await expect(page.getByRole("alert")).toContainText("カメラ");

  await page.getByLabel("ワンタイムコード").fill(example);

  await expect(
    page.getByRole("button", { name: "ライブラリを開く" })
  ).toBeEnabled();
});
