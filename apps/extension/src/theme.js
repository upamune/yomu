const dark = matchMedia("(prefers-color-scheme: dark)");
function theme() {
  document.documentElement.classList.toggle("dark", dark.matches);
}
theme();
dark.addEventListener("change", theme);
