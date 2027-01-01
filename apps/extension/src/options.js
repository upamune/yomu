import { ext } from "./browser.js";
import { destination, permission } from "./urls.js";

const field = document.querySelector("#origin");
const status = document.querySelector("#status");
const config = await ext.storage.local.get("origin");
field.value = config.origin ?? "";
document.querySelector("form").onsubmit = async (event) => {
  event.preventDefault();
  const origin = destination(field.value.trim());
  if (!origin) {
    status.textContent = "yomu のトップページの HTTPS URL を入力してください。";
    return;
  }
  try {
    if (!(await ext.permissions.request(permission(origin)))) {
      status.textContent = "保存するには yomu へのアクセスを許可してください。";
      return;
    }
    const { origin: old } = await ext.storage.local.get("origin");
    await ext.storage.local.set({ origin });
    if (old && permission(old).origins[0] !== permission(origin).origins[0])
      await ext.permissions.remove(permission(old));
    field.value = origin;
    status.textContent = "接続先を設定しました。";
    await ext.tabs.create({ url: origin });
  } catch {
    status.textContent = "接続先を設定できませんでした。";
  }
};
