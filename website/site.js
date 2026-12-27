const modes = Array.from(document.querySelectorAll(".modes button"));
const desktop = document.querySelector(".desktop"),
  phone = document.querySelector(".phone img"),
  compact = document.querySelector("source"),
  caption = document.querySelector("#caption");
const captions = {
  subscriptions: caption.innerHTML,
  queue:
    "保存した記事の要点と質問を開けます。読み終えたら <kbd>E</kbd> で次の記事へ。",
  parallel:
    "<kbd>1</kbd> で原文、<kbd>2</kbd> で対訳、<kbd>3</kbd> で日本語だけの表示に切り替えられます。",
};
const screens = {
  subscriptions: "購読中の記事一覧",
  queue: "あとで読むと記事の要点",
  parallel: "段落ごとの原文と日本語訳",
};
const small = matchMedia(compact.media);
function select(button) {
  const screen = button.dataset.screen;
  const mobile = screen === "subscriptions" ? "parallel" : screen;
  desktop.src = "assets/" + screen + "1220.webp";
  desktop.alt = screens[screen] + "（Web 版）";
  compact.srcset = "assets/" + screen + "390.webp";
  phone.src = "assets/" + mobile + "390.webp";
  phone.alt =
    screens[small.matches ? screen : mobile] + "（スマートフォン表示）";
  caption.innerHTML = captions[screen];
  for (const option of modes)
    option.setAttribute("aria-pressed", String(button === option));
}
for (const button of modes)
  button.addEventListener("click", () => select(button));
small.addEventListener("change", () =>
  select(document.querySelector("[aria-pressed=true]")),
);
select(modes[0]);
document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing)
    return;
  const choice = modes[Number(event.key) - 1];
  if (choice && desktop.parentElement.getBoundingClientRect().bottom > 0)
    select(choice);
});
const copy = document.querySelector("#copy");
let timer;
copy.addEventListener("click", async () => {
  const code = document.querySelector("code");
  try {
    await navigator.clipboard.writeText(code.textContent);
    copy.textContent = "コピーしました";
  } catch {
    window.getSelection().selectAllChildren(code);
    copy.textContent = "選択したコマンドをコピー";
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    copy.textContent = "コピー";
  }, 2800);
});
