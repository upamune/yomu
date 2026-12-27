const modes = Array.from(document.querySelectorAll(".modes button"));
const article = document.querySelector("article");
function select(button) {
  article.dataset.mode = button.dataset.mode;
  for (const option of modes)
    option.setAttribute("aria-pressed", String(button === option));
  article.querySelector(".passages").scrollTop = 0;
}
for (const button of modes)
  button.addEventListener("click", () => select(button));
document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing)
    return;
  const mode = modes[Number(event.key) - 1];
  if (
    mode &&
    article.getBoundingClientRect().top < innerHeight &&
    article.getBoundingClientRect().bottom > 0
  )
    select(mode);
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
