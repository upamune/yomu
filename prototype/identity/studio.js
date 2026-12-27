const get = (id) => document.getElementById(id);
const url = new URL(location.href);
const labels = {
  A: [
    "切り込み",
    "y の先に、栞と同じ切り込み。太めの線で、小さな表示でも名前が読めます。",
  ],
  B: [
    "斜体",
    "右に流れる細いセリフ体。雑誌の題字のように、記事の上に置いても自然です。",
  ],
  C: [
    "丸い線",
    "一筆ずつ、角のない線でつなぐ形。栞の直線と対になる、柔らかいロゴです。",
  ],
};
const keys = Object.keys(labels);
const pages = ["logos", "system", "live"];
const fixtures = {
  demo: "サンプル",
  worst: "長い見出し",
  empty: "0 件",
  one: "1 件",
  huge: "1,000 件",
};
const param = (k, list) =>
  list.includes(url.searchParams.get(k)) ? url.searchParams.get(k) : list[0];
let word = param("logo", ["C", "A", "B"]),
  theme = param("theme", ["light", "dark"]),
  page = param("sheet", pages);
let fixture = param("data", Object.keys(fixtures)),
  ready = false,
  saved = false,
  read = false;
const idx = (k) => keys.indexOf(k) + 1;
const tile = mark.replace("<svg ", '<svg class="tile" aria-hidden="true" ');
const lockup = (k) =>
  `<span class="lockup" role="img" aria-label="yomu" data-letter="${k}">${tile}${wordmark(k)}</span>`;
const color = (role) => tokens.colors[role][theme === "dark" ? 1 : 0];
const current = (k) => k === word;
const symbol = (icon) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${icon}</svg>`;
const moon = symbol(
  '<path d="M20.6 14.8A9 9 0 0 1 9.2 3.4 9 9 0 1 0 20.6 14.8Z"/>',
);
const sun = symbol(
  '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>',
);
const arrow = symbol('<path d="M4 12h16m-6-6 6 6-6 6"/>');
const down = symbol('<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>');
const svgDownload = (k, withIcon = true) => {
  const [w, h, paths] = typepaths[k];
  const size = ((k === "B" ? 81 : 75) * w) / h;
  const x = withIcon ? 128.57 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + size} ${withIcon ? 104 : (size * h) / w}" width="${x + size}" height="${withIcon ? 104 : (size * h) / w}" color="${color("ink")}" fill="${color("ink")}">${withIcon ? mark.replace('width="256" height="256"', 'width="100" height="100" y="2"') : ""}<svg x="${x}" y="${withIcon ? (k === "B" ? 21.22 : 20.5) : 0}" width="${size}" height="${(size * h) / w}" viewBox="0 0 ${w} ${h}">${paths}</svg></svg>`;
};
const downloadLink = (text, value, name, type) =>
  `<a download="yomu-${name}" href="data:${type};charset=utf-8,${encodeURIComponent(value)}">${down}${text}</a>`;
function gallery() {
  get("logos").innerHTML = `
 <div class="sectionLine"><span>C2　薄紙</span><span>0${idx(word)}　${labels[word][0]}</span></div>
 ${location.protocol === "file:" ? "" : '<div class="try-links"><a href="./storybook/index.html?path=/story/yomu-overview--catalog">Storybook ↗</a><a href="./storybook/iframe.html?id=screens-workspace--bilingual&amp;viewMode=story">対訳と AI 質問を試す ↗</a></div>'}
 <div class="proof">${lockup(word)}</div>
 <div class="choices" role="group" aria-label="ロゴを選択">${keys
   .map(
     (k) => `
 <button data-key="${k}" aria-label="0${idx(k)} ${labels[k][0]}" aria-pressed="${current(k)}">
 <span class="cap">0${idx(k)}　${labels[k][0]}<i></i></span>
 ${wordmark(k)}
 </button>`,
   )
   .join("")}</div>
 <div class="caption"><p>${labels[word][1]}</p>
 <button class="action" data-page="live">このロゴで試し読み ${arrow}</button></div>
 <section class="block">
 <h2>表示サイズ</h2>
 <div class="samples"><div>${lockup(word)}<small>一覧　28</small></div><div>${lockup(word)}<small>端末登録　40</small></div>
 <div class="icons">${Object.values(displays)
   .map((d) => `<img width="48" height="48" src="${d}" alt="">`)
   .join("")}<small>iOS　標準・ダーク・色合い調整</small></div></div>
 </section>
 <div class="files">
 ${downloadLink("アイコンとロゴ", svgDownload(word), word + "-" + theme + ".svg", "image/svg+xml")}
 ${downloadLink("ロゴ単体", svgDownload(word, false), "word-" + word + "-" + theme + ".svg", "image/svg+xml")}
 <a download="yomu-C2.zip" href="data:application/zip;base64,${kitData}">${down}アプリアイコン</a>
 </div>`;
}
const roles = {
  paper: "紙面",
  list: "見出し一覧",
  rail: "サイドバー",
  ink: "本文",
  soft: "副見出し",
  dim: "補足",
  line: "区切り線",
  edge: "輪郭",
  link: "操作・未読",
  onLink: "主ボタンの文字",
  focus: "選択面",
  hover: "ホバー",
  gold: "スター",
  glow: "引用の強調",
  danger: "エラー",
};
function system() {
  const samples = (group, draw) =>
    Object.entries(tokens[group])
      .map(
        ([k, v]) =>
          `<div class="token"><code>${k}</code>${draw(k, v)}<b>${v}</b></div>`,
      )
      .join("");
  get("system").innerHTML = `
 <div class="sectionLine"><h1>デザインシステム</h1>${downloadLink("定義を保存", JSON.stringify(tokens, null, 2), "tokens.json", "application/json")}</div>
 <section class="block components"><div><h2>見出しと操作</h2><p>記事の行で既読を、栞で保存を切り替えられます。</p>
 <div class="row"><button class="action" data-page="live">試し読み ${arrow}</button><button id="toggle" aria-pressed="${saved}">${saved ? "保存を解除" : "あとで読む"}</button></div></div>
 <div class="example">
 <button id="exampleRow" aria-pressed="${read}" aria-label="${read ? "未読に戻す" : "既読にする"}">
 <span class="source">港の便り　${read ? "既読" : "未読"}</span>
 <strong>フィヨルドを渡る、35分の通勤</strong>
 <span>ノルウェーの西海岸では、フェリーで職場に通う人がいる。</span></button>
 <button aria-label="栞" id="bookmark" aria-pressed="${saved}">${symbol('<path d="M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4Z"/>')}</button>
 </div></section>
 <section class="block"><h2>色</h2><p>朱色 ${brand.background} はアイコン用です。操作には ${color("link")} を使います。色を押すと値をコピーできます。</p>
 <div class="palette">${Object.entries(roles)
   .map(
     ([k, v]) =>
       `<button data-copy="${color(k)}"><i style="background:${color(k)}"></i><span>${v}<code>${k}</code></span><code>${color(k)}</code></button>`,
   )
   .join("")}</div></section>
 <section class="block details">
 <div><h2>余白</h2>${samples("space", (k, v) => `<i class="space" style="width:${v * 3}px"></i>`)}</div>
 <div><h2>角丸</h2>${samples("radius", (k, v) => `<i class="radius" style="border-radius:${v}px"></i>`)}
 <p>操作領域の最小値はタッチ対応WebとiOSで44、Androidで48。各環境の論理単位を使います。</p></div>
 <div><h2>文字</h2>${samples("type", (k, v) => `<span style="font-size:${v / 16}rem">朝の便</span>`)}<p>Apple版はDynamic Typeに合わせて拡大します。</p></div>
 </section>`;
}
function designData() {
  const vars = Object.fromEntries(Object.keys(roles).map((k) => [k, color(k)]));
  Object.assign(vars, {
    accent: vars.link,
    muted: vars.dim,
    ribbon: vars.link,
    font: '-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif',
    clock: "var(--font)",
    body: "var(--font)",
    leading: 1.9,
    reading: tokens.type.reading / 16 + "rem",
    measure: "36em",
    weight: 650,
    radius: tokens.radius.row + "px",
    gutter: tokens.space.lg + "px",
    stroke: 1.72,
    ease: "ease-out",
    press: "120ms",
    popover: "160ms",
    sheet: "240ms",
  });
  return {
    parts: { layout: "A", type: "A" },
    indicators: { saved: "bookmark" },
    data: fixture,
    tile,
    word: wordmark(word),
    mode: theme,
    css: Object.entries(vars)
      .map(([k, v]) => "--" + k + ":" + v + ";")
      .join(""),
  };
}
function send() {
  get("reader").contentWindow.postMessage({ identity: designData() }, "*");
}
function live() {
  get("toolbar").innerHTML =
    `<div>${keys.map((k) => `<button aria-pressed="${current(k)}" data-key="${k}">0${idx(k)} ${labels[k][0]}</button>`).join("")}</div><select aria-label="表示データ">${Object.entries(
      fixtures,
    )
      .map(
        ([k, v]) =>
          `<option value="${k}" ${k === fixture ? "selected" : ""}>${v}</option>`,
      )
      .join("")}</select>`;
  if (!get("reader").hasAttribute("srcdoc"))
    get("reader").srcdoc = readerDocument.replace("PICTURE_DATA", () =>
      JSON.stringify(pictures),
    );
  if (ready) send();
}
function render() {
  document.documentElement.style.cssText =
    Object.keys(roles)
      .map((k) => "--" + k + ":" + color(k) + ";")
      .join("") +
    "color-scheme:" +
    theme;
  get("home").innerHTML = lockup(word);
  get("theme").innerHTML = theme === "light" ? moon : sun;
  get("theme").setAttribute(
    "aria-label",
    theme === "light" ? "ダークモード" : "ライトモード",
  );
  document
    .querySelectorAll("header nav button")
    .forEach((el) => el.setAttribute("aria-pressed", el.dataset.page === page));
  for (const k of pages) get(k).hidden = k !== page;
  if (page === "live") live();
  else if (page === "system") system();
  else gallery();
  url.search = new URLSearchParams({
    sheet: page,
    logo: word,
    theme,
    data: fixture,
  });
  try {
    history.replaceState(null, "", url);
  } catch {}
}
let timeout;
async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    get("notice").textContent = value + " をコピーしました";
  } catch {
    get("notice").textContent = value;
  }
  clearTimeout(timeout);
  timeout = setTimeout(() => (get("notice").textContent = ""), 2200);
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("button");
  if (!el) return;
  const { key, page: next, copy: value } = el.dataset;
  if (value) {
    copy(value);
    return;
  }
  if (next) {
    page = next;
    scrollTo(0, 0);
  }
  if (key) word = key;
  if (el.id === "theme") theme = theme === "light" ? "dark" : "light";
  if (["toggle", "bookmark"].includes(el.id)) saved = !saved;
  if (el.id === "exampleRow") read = !read;
  render();
  if (key)
    get(page)
      .querySelector('[data-key="' + word + '"]')
      ?.focus({ preventScroll: true });
  if (el.id) get(el.id)?.focus({ preventScroll: true });
});
function step(d) {
  word = keys[(keys.indexOf(word) + keys.length + d) % keys.length];
  render();
  get(page)
    .querySelector('[data-key="' + word + '"]')
    ?.focus({ preventScroll: true });
}
window.addEventListener("message", (e) => {
  if (e.source !== get("reader").contentWindow) return;
  if (e.data === "ready") {
    ready = true;
    send();
  }
  if (page === "live" && ["prev", "next"].includes(e.data))
    step(e.data === "next" ? 1 : -1);
});
document.addEventListener("keydown", (e) => {
  if (
    e.target.closest("select,input") ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    page === "system"
  )
    return;
  if (["ArrowRight", "ArrowLeft"].includes(e.key)) {
    e.preventDefault();
    step(e.key === "ArrowRight" ? 1 : -1);
  }
});
get("toolbar").addEventListener("change", (e) => {
  fixture = e.target.value;
  render();
});
render();
