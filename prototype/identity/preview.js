// This script runs inside the existing offline reader. No accounts or storage.
const baseline = structuredClone({ articles, feeds });
let fixtureName;
function setFixture(next) {
  if (next === fixtureName) return;
  fixtureName = next;
  ({ articles, feeds } = structuredClone(baseline));
  if (next === "worst") {
    feeds[0][0] = "Aleksandra Wiśniewska-Kowalczyk の北欧建築・デザイン通信";
    feeds[1][0] = "音";
    feeds[2][0] = "نور الهدى عبد الرحمن";
    feeds[3][0] = "旅のがっこう 🚃";
    articles[0][2] =
      "【年末年始の運航案内】フィヨルドを渡る朝のフェリーと高速バスの接続について｜2026年12月・2027年1月の臨時便と、折りたたみ自転車を持ち込む際の注意事項";
    articles[0][3] =
      "詳しい乗り継ぎは https://example.org/transport/fjord-timetable/2026/holiday-service/connection-information-and-luggage-guidelines-for-bicycles/ を確認してください。";
    articles[1][2] = "音";
    articles[2][2] = "無題";
    articles[2][3] = "";
    articles[3][2] =
      "🌊 雨上がりの水辺を歩く。港から旧市街までの散歩道と、週末だけ開く焼き菓子店 🥨｜冬のコペンハーゲン便り 第128号";
  }
  if (next === "huge")
    articles = Array.from({ length: 1000 }, (_, i) => {
      const row = [...baseline.articles[i % baseline.articles.length]];
      row[2] = row[2] + "　#" + (i + 1);
      return row;
    });
  if (next === "one") articles = articles.slice(0, 1);
  if (next === "empty") articles = [];
  seen = new Set(next === "demo" ? [0, 5, 6, 7, 8, 9, 10, 11] : []);
  saved = new Set(articles.length > 2 ? [2] : []);
  wiki = new Map();
  drafts = {};
  questions = {};
  scroll = {};
  asking = false;
  term = "";
  times = ["07:30", "12:15", "18:30"];
  slot = 0;
  if (articles.length > 2) startPrefs();
  cur = articles.length ? 0 : -1;
  scope = next === "demo" ? "issue" : "all";
  opened = cur >= 0;
  el("app").classList.remove("nav", "focusMode");
  el("shade").hidden = true;
  if (el("modal").open) el("modal").close();
  render(true);
  el("rows").scrollTop = 0;
}
function skin(x) {
  const root = document.documentElement;
  const paperBox = el("paper");
  const top = paperBox.getBoundingClientRect().top;
  const anchor =
    paperBox.scrollTop < 8
      ? null
      : [...paperBox.querySelectorAll(".story>*")].find(
          (e) => e.getBoundingClientRect().bottom > top + 1,
        );
  const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
  const scale = root.style.getPropertyValue("--copy");
  root.style.cssText = x.css;
  if (scale) root.style.setProperty("--copy", scale);
  root.dataset.layout = x.parts.layout;
  root.dataset.type = x.parts.type;
  root.dataset.saved = x.indicators.saved;
  root.dataset.highlight = x.indicators.highlight;
  setTheme(x.mode === "dark");
  el("switchBrand").innerHTML = x.tile + x.word;
  el("switchBrand").setAttribute("aria-label", "yomu");
  el("switchBrand").title = "yomu";
  el("switchBrand").removeAttribute("aria-haspopup");
  el("switchBrand").disabled = true;
  setFixture(x.data);
  if (anchor?.isConnected)
    paperBox.scrollTop += anchor.getBoundingClientRect().top - top - offset;
}
window.addEventListener("message", (e) => {
  if (e.source === parent && e.data?.identity) skin(e.data.identity);
});
document.addEventListener("keydown", (e) => {
  if (
    e.isComposing ||
    e.metaKey ||
    e.altKey ||
    e.ctrlKey ||
    e.target.closest("input,select,textarea,[contenteditable],dialog")
  )
    return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight")
    parent.postMessage(e.key === "ArrowLeft" ? "prev" : "next", "*");
});
parent.postMessage("ready", "*");
