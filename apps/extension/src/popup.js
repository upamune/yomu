import { ext } from "./browser.js";
const $ = (selector) => document.querySelector(selector);
const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
const note = $("#note");
const submit = $("#memo button");
const action = $("#action");
const settings = () => ext.runtime.openOptionsPage();
$("#settings").onclick = settings;
$("#title").textContent = tab?.title?.trim() || "無題のページ";
$("#title").title = $("#title").textContent;
$("#site").textContent = tab?.url ? new URL(tab.url).hostname : "";
let saved = false;
let origin;

function updateSubmit() {
  submit.disabled = !saved || note.readOnly || !note.value.trim();
}
note.oninput = updateSubmit;
function display(state, text, label, click) {
  document.body.dataset.state = state;
  $("#status").textContent = text;
  action.hidden = !label;
  action.textContent = label ?? "";
  action.onclick = click ?? null;
}
function explain(message) {
  if (note.value) return;
  $("#memo").classList.add("inactive");
  $("#notice").hidden = false;
  $("#notice").textContent = message;
}
async function send(memo = false) {
  note.readOnly = memo;
  updateSubmit();
  display("saving", memo ? "メモを保存中…" : "保存中…");
  const result = await ext.runtime
    .sendMessage({
      type: "save",
      tabId: tab?.id,
      url: tab?.url,
      expectedOrigin: origin,
      note: memo ? note.value : undefined,
    })
    .catch(() => null);
  note.readOnly = false;
  origin = result?.origin ?? origin;
  if (origin) $("#library").href = origin + "/?view=saved";
  switch (result?.state) {
    case "saved":
      saved = true;
      const article =
        origin + "/?view=saved&item=" + encodeURIComponent(result.id);
      if (memo) note.value = "";
      display(
        "saved",
        memo ? "メモを保存しました" : "あとで読むに保存済み",
        "記事を開く",
        () => ext.tabs.create({ url: article }),
      );
      break;
    case "setup":
      explain("保存先を設定し、yomu にログインしてください。");
      display("setup", "初回設定", "設定", settings);
      break;
    case "invalid":
      explain(
        "公開されている記事を開いてから、もう一度アイコンを押してください。",
      );
      display("invalid", "このページは保存できません");
      break;
    case "login":
      explain(
        "ログインしたら、この記事に戻ってもう一度アイコンを押してください。",
      );
      display("login", "ログインが必要です", "yomu を開く", () =>
        ext.tabs.create({ url: origin }),
      );
      break;
    default:
      display(
        "failed",
        memo ? "メモを保存できませんでした" : "保存できませんでした",
        "再試行",
        () => send(memo),
      );
  }
  updateSubmit();
}
$("#memo").onsubmit = (event) => {
  event.preventDefault();
  if (!submit.disabled) void send(true);
};
note.onkeydown = (event) => {
  if (
    event.key === "Enter" &&
    (event.metaKey || event.ctrlKey) &&
    !event.isComposing
  ) {
    event.preventDefault();
    $("#memo").requestSubmit();
  }
};
await send();
