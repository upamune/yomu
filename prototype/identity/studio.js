const get = (id) => document.getElementById(id);
const url = new URL(location.href);
const param = (name, options) =>
  options.includes(url.searchParams.get(name))
    ? url.searchParams.get(name)
    : options[0];
const variant = () => param("variant", icons);
const mode = () => param("theme", ["light", "dark"]);
const view = () => param("view", ["grid", "live", "spec"]);
const sheet = () => param("sheet", ["icons", "ribbons", "systems"]);
const dataModes = {
  demo: "サンプル",
  worst: "長い見出し",
  empty: "0件",
  one: "1件",
  huge: "1,000件",
};
const sizes = { auto: "ウィンドウ幅", fold: "Fold 内画面", phone: "スマホ" };
function suggested(k) {
  const [word, color, type, layout] = defaults[k];
  return { mark: k, word, color, type, layout };
}
function optionsFor(part) {
  if (part === "color") return Object.keys(colors);
  return part === "mark" ? icons : keys;
}
function labelFor(part, k) {
  return {
    mark: iconNames[k],
    word: words[k],
    color: colorNames[k],
    type: types[k]?.name,
    layout: layouts[k]?.name,
  }[part];
}
const chosen = () =>
  Object.fromEntries(
    Object.keys(parts).map((part) => [
      part,
      param(part, [suggested(variant())[part], ...optionsFor(part)]),
    ]),
  );
function update(values) {
  for (const [k, v] of Object.entries(values)) {
    if (v === null) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  history.replaceState(null, "", url);
  render();
}
function choose(k, screen = view()) {
  if (sheet() === "ribbons" && !["square", "circle"].includes(mask()))
    url.searchParams.delete("mask");
  const overrides = Object.fromEntries(
    Object.keys(parts).map((part) => [part, null]),
  );
  update({ ...overrides, variant: k, view: screen });
}
const symbols = {
  moon: '<path d="M20 15A9 9 0 0 1 9 4a8.8 8.8 0 1 0 11 11Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  square: '<rect x="3" y="3" width="18" height="18" rx="5"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
  go: '<path d="M5 19 19 5M6 5h13v13"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  bookmark: '<path d="M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z"/>',
  waves: '<path d="M2 6q5-4 10 0t10 0M2 12q5-4 10 0t10 0M2 18q5-4 10 0t10 0"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  mix: '<path d="M3 7h10M17 7h4M3 17h4m4 0h10"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  star: '<path d="m12 2 3 6.4 7 1-5 5 1.3 7-6.3-3.5-6.3 3.5 1.3-7-5-5 7-1Z"/>',
  auto: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v3M7 21h10"/>',
  fold: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  phone:
    '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18.5h2"/>',
};
const icon = (key) => svg("0 0 24 24", symbols[key], "glyph");
const button = (action, label, bits = label, on = null) =>
  `<button type="button" data-cmd="${action}" title="${label}" aria-label="${label}" ${on === null ? "" : 'aria-pressed="' + on + '"'}>${bits}</button>`;
const bar = (name, group, current) =>
  `<div class="bar">${Object.entries(group)
    .map(([k, v]) => button(name + " " + k, v, icon(k), current === k))
    .join("")}</div>`;
const mask = () => param("mask", Object.keys(appearances));
const size = () => param("size", Object.keys(sizes));
const dataMode = () => param("data", Object.keys(dataModes));
function renderHeader() {
  const grid = view() === "grid";
  get("menu").innerHTML = `
 <div class="left">${grid ? "<strong>yomu</strong><span>デザイン比較</span>" : button("view grid", "一覧に戻る", icon("grid") + "<span>一覧に戻る</span>")}</div>
 ${grid ? `<div class="tabs">${button("sheet icons", "新案", "新案", sheet() === "icons")}${button("sheet ribbons", "栞の比較", "栞の比較", sheet() === "ribbons")}${button("sheet systems", "ロゴと紙面", "ロゴと紙面", sheet() === "systems")}</div>` : `<div class="tabs">${button("view live", "試し読み", "試し読み", view() === "live")}${button("view spec", "仕様と素材", "仕様と素材", view() === "spec")}${button("mix", "組み合わせ", icon("mix") + "<span>組み合わせ</span>")}</div>`}
 <div class="tools">${view() === "live" ? bar("size", sizes, size()) : ""}
 ${button("theme", mode() === "light" ? "ダークモード" : "ライトモード", icon(mode() === "light" ? "moon" : "sun"))}</div>`;
}
const appearances = {
  square: "iOS",
  tinted: "iOS 着色",
  circle: "Android",
  mono: "Android 単色",
};
const ribbons = ["C", "C1", "C2", "C3"];
function gallery() {
  if (sheet() === "systems") {
    samples();
    return;
  }
  const compare = sheet() === "ribbons";
  const keys = compare ? ribbons : fresh;
  const theme = mode();
  const selected = mask();
  const filters = compare ? { square: "角丸", circle: "円形" } : appearances;
  const preview = compare && !filters[selected] ? "square" : selected;
  const group = keys
    .map((k) => {
      const old = !!previous[k];
      const others = old
        ? [
            ["square", theme],
            ["circle", theme],
          ]
        : [
            ["square", "light"],
            ["square", "dark"],
            ["circle", "light"],
            ["mono", theme],
          ]
            .filter(
              ([s, m]) => s !== preview || (s === "square" && m !== theme),
            )
            .slice(0, 3);
      return `<button class="board" data-cmd="choose ${k}" aria-label="${k} ${iconNames[k]} で試し読み">
    ${appIcon(k, preview)}
    <span class="caption"><span>${k}</span>${old ? "元の栞" : iconNames[k]}</span>
    ${compare ? `<span class="explain">${descriptions[k]}</span>` : `<span class="cuts">${others.map(([shape, style]) => appIcon(k, shape, style)).join("")}${appIcon(k, preview)}</span>`}
   </button>`;
    })
    .join("");
  const other = Object.keys(previous)
    .map((k) =>
      button(
        "choose " + k,
        k + " " + iconNames[k] + " で試し読み",
        appIcon(k, "square") +
          `<span>${k}<span>　${iconNames[k]}</span></span>`,
      ),
    )
    .join("");
  get("grid").innerHTML = `
   <div class="filter">${Object.entries(filters)
     .map(([key, label]) =>
       button("mask " + key, label, label, preview === key),
     )
     .join("")}</div>
   <div class="collection">${group}</div>
   <p>${compare ? "元のCは前回のイラストです。" : "新案を選んで試し読み。"}${!compare ? "<br class=mobile>" : " "}${preview === "circle" || preview === "mono" ? "Android は円形マスクでの表示例です。" : "新案の角丸アイコンは Icon Composer で描画しました。"}</p>
   ${compare ? "" : `<aside class="previous"><h2>前回の候補</h2><div>${other}</div></aside>`}`;
}
function samples() {
  const matched = ["C1", "I", "J", "K"];
  const title =
    '<b class="sample-title"><span>フィヨルドを渡る、</span><span>35分の通勤</span></b>';
  const image = `<img class="scene" alt="" src="${pictures.ferry}">`;
  const source = `<span class="credit">${icon("waves")} Passage <time>07:12</time> ${icon("bookmark")}</span>`;
  const lead =
    '<span class="lead">ノルウェーの西海岸では、フェリーで職場に通う人がいる。対岸の町まで車なら山を迂回して1時間半。</span>';
  const samples = [
    source + title + image + lead,
    source + title + lead + image,
    image + source + title + lead,
    '<span class="issue">07:30 <i></i> 朝便</span>' +
      source +
      title +
      lead +
      image,
  ];
  get("grid").innerHTML =
    '<div class="systems">' +
    matched
      .map((k, i) => {
        const { color, layout, type, word } = suggested(k);
        const palette = colors[color][mode()];
        return `<button class="system" data-cmd="choose ${k}" data-layout="${layout}" aria-label="${layouts[layout].name}で試し読み">
    <span class="sysLabel"><span>0${i + 1}　${layouts[layout].name}</span>${icon("go")}</span>
    <span class="sampleWord">${wordmark(word)}</span>
    <span class="strip">${["ink", "accent", "gold", "glow", "paper"].map((role) => `<i style="background:${palette[role]}"></i>`).join("")}</span>
    <span class="articleSample">${samples[i]}</span>
    <span class="sysLabel"><span>${types[type].name}</span><span>${types[type].size}px / ${types[type].leading}</span></span>
   </button>`;
      })
      .join("") +
    "</div><p>紙面を選ぶと同じ号を開きます。「組み合わせ」でアイコンや書体を差し替えられます。</p>";
  document
    .querySelectorAll(".system")
    .forEach(
      (el, i) =>
        (el.style.cssText = cssVars(resolve(suggested(matched[i])), mode())),
    );
}
function designData() {
  const c = chosen(),
    t = resolve(c);
  return {
    parts: c,
    indicators: t.indicators,
    word: wordmark(c.word),
    tile: appIcon(c.mark, mask()),
    mode: mode(),
    css: cssVars(t, mode()),
    data: dataMode(),
  };
}
let ready = false;
function live() {
  if (!get("reader").hasAttribute("srcdoc")) {
    get("reader").srcdoc = readerDocument.replace("PICTURE_DATA", () =>
      JSON.stringify(pictures),
    );
  }
  get("live").dataset.size = size();
  if (ready)
    get("reader").contentWindow.postMessage({ identity: designData() }, "*");
}
function switcher() {
  const k = variant();
  const changed = JSON.stringify(chosen()) !== JSON.stringify(suggested(k));
  get("variants").innerHTML =
    button("step -1", "前の案", icon("left")) +
    `<strong>${k}　${changed ? "組み合わせ" : iconNames[k]}</strong>` +
    button("step 1", "次の案", icon("right")) +
    (view() === "live"
      ? `<select aria-label="テストデータ" id="dataMode">${Object.entries(
          dataModes,
        )
          .map(
            ([value, name]) =>
              `<option value="${value}" ${dataMode() === value ? "selected" : ""}>${name}</option>`,
          )
          .join("")}</select>`
      : "");
}
function chooserSample(part, k) {
  if (part === "mark") return appIcon(k, mask());
  if (part === "word") return wordmark(k);
  if (part === "color") {
    const { accent, glow, rail } = colors[k][mode()];
    return `<i style="background:linear-gradient(to right,${accent} 0 50%, ${glow} 50% 75%,${rail} 75%)"></i>`;
  }
  if (part === "type" && k === "D") return "時刻を等幅";
  return labelFor(part, k);
}
function composition() {
  const c = chosen();
  const scroll = get("mix").scrollTop;
  get("mix").innerHTML =
    `<div class="mixhead"><h2>組み合わせ</h2>${button("close", "閉じる", icon("close"))}</div>
 <div class="lockup">${appIcon(c.mark, mask())}${wordmark(c.word)}</div>
 ${Object.entries(parts)
   .map(
     ([part, label]) =>
       `<fieldset data-part="${part}"><legend>${label}</legend>${optionsFor(
         part,
       )
         .map((k) =>
           button(
             "set " + part + " " + k,
             label + " " + labelFor(part, k),
             chooserSample(part, k),
             c[part] === k,
           ),
         )
         .join("")}</fieldset>`,
   )
   .join("")}
 <div class="mixfoot">${button("reset", "元の案に戻す")}${button("close", "この組み合わせで見る")}</div>`;
  get("mix").querySelector(".lockup").style.cssText = cssVars(
    resolve(c),
    mode(),
  );
  get("mix").scrollTop = scroll;
}
function specs() {
  const c = chosen(),
    t = resolve(c),
    p = t.color[mode()];
  const downloads = {
    icon: "原画 SVG",
    ...(proposals[c.mark]
      ? { mono: "単色 SVG", kit: "iOS・Android 素材 ZIP" }
      : {}),
    word: "ロゴ SVG",
    json: "トークン JSON",
    css: "トークン CSS",
  };
  const reference = Object.entries(parts)
    .map(([part, label]) => label + "　" + labelFor(part, c[part]))
    .join("　");
  get("spec").innerHTML = `<div class="spec-body">
 <div class="specIntro"><div><div class="lockup">${appIcon(c.mark, mask())}${wordmark(c.word)}</div>
 <p>${descriptions[c.mark]} ${layoutNotes[c.layout]}</p></div>
 <div class="scales">${[96, 48, 32, 24, 16].map((n) => `<span style="--sz:${n}px">${appIcon(c.mark, mask())}<small>${n}</small></span>`).join("")}</div></div>
 <div class="reference">${reference}</div>
 <div class="specRow"><h2>配色</h2><div class="swatches">${Object.entries(p)
   .map(
     ([role, value]) =>
       `<span><i style="background:${value}"></i>${roles[role]}<code>${value}</code></span>`,
   )
   .join("")}</div></div>
 <div class="specRow"><h2>組版</h2><div><h3>フィヨルドを渡る、35分の通勤</h3><p class="copy">今週から冬のダイヤに切り替わり、始発が午前6時40分から6時15分に変わった。海を渡る時間は、これまでと同じ35分だ。</p>
 <small>${types[c.type].name}　本文 ${types[c.type].size}px　行高 ${types[c.type].leading}　最大 ${types[c.type].measure} 字</small></div></div>
 <div class="specRow"><h2>操作と余白</h2><div><div class="states"><span><i></i>未読</span><span>既読</span><span>${icon("bookmark")}保存済み</span><span>${icon("star")}スター</span><mark>強調</mark></div>
 <p>基本単位 4px　左右余白 ${t.spacing.gutter}px　角丸 ${t.radius}px　線幅 ${t.iconStroke}px</p>
 <small>タップ領域は iOS 44pt、Android 48dp。押下 120ms、ポップオーバー 160ms、シート 240ms。視差効果を減らす設定では移動を省きます。</small></div></div>
 <div class="specRow"><h2>書き出し</h2><div class="downloads">${Object.entries(
   downloads,
 )
   .map(([k, name]) => button("save " + k, name, icon("download") + name))
   .join("")}</div></div></div>`;
  get("spec").style.cssText = cssVars(t, mode());
}
function assets(c, theme) {
  const t = resolve(c),
    ink = t.color[theme].ink;
  return {
    icon: iconSource(c.mark, "bleed"),
    ...(proposals[c.mark] ? { mono: monoSource(c.mark) } : {}),
    word: wordmark(c.word, ink),
    json: JSON.stringify(t, null, 2),
    css:
      ":root {\n" +
      cssVars(t, "light") +
      '\n}\n:root[data-theme="dark"] {\n' +
      cssVars(t, "dark") +
      "\n}\n@media (prefers-reduced-motion: reduce) {\n  :root { --press: 0ms; --popover: 0ms; --sheet: 0ms; }\n}\n",
  };
}
function save(key) {
  const c = chosen();
  const a = document.createElement("a");
  if (key === "kit") {
    a.href = "data:application/zip;base64," + kits[c.mark];
    a.download = "yomu-" + c.mark + ".zip";
    a.click();
    return;
  }
  const content = assets(c, mode())[key];
  const ext = key === "icon" || key === "mono" || key === "word" ? "svg" : key;
  a.href = URL.createObjectURL(
    new Blob([content], {
      type:
        ext === "svg"
          ? "image/svg+xml"
          : ext === "css"
            ? "text/css"
            : "application/json",
    }),
  );
  a.download =
    "yomu-" +
    Object.values(c).join("") +
    "-" +
    key +
    (key === "word" ? "-" + mode() : "") +
    "." +
    ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function render() {
  const screen = view();
  document.documentElement.dataset.mode = mode();
  document.documentElement.dataset.view = screen;
  document.documentElement.dataset.sheet = sheet();
  renderHeader();
  for (const name of ["grid", "live", "spec"])
    get(name).hidden = screen !== name;
  get("variants").hidden = screen === "grid";
  if (screen === "grid") gallery();
  else {
    switcher();
    if (screen === "live") live();
    else specs();
  }
  if (get("mix").open) composition();
}
function cycle(d) {
  const options =
    sheet() === "ribbons" && ribbons.includes(variant()) ? ribbons : icons;
  choose(
    options[(options.indexOf(variant()) + d + options.length) % options.length],
    "grid" === view() ? "live" : view(),
  );
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cmd]");
  if (!b) return;
  const [action, k, v] = b.dataset.cmd.split(" ");
  if (action === "choose") choose(k, "live");
  else if (action === "theme")
    update({ theme: mode() === "dark" ? "light" : "dark" });
  else if (action === "step") cycle(Number(k));
  else if (action === "mix") {
    composition();
    get("mix").showModal();
  } else if (action === "close") get("mix").close();
  else if (action === "reset") choose(variant());
  else if (action === "set") update({ [k]: v });
  else if (action === "save") save(k);
  else update({ [action]: k });
  if (["view", "choose", "sheet"].includes(action)) window.scrollTo(0, 0);
  if (e.detail === 0 && b.dataset.cmd !== "mix")
    document
      .querySelector('[data-cmd="' + b.dataset.cmd + '"]')
      ?.focus({ preventScroll: true });
});
get("mix").addEventListener("click", (e) => {
  if (e.target === get("mix")) {
    const r = e.target.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      e.target.close();
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "dataMode") update({ data: e.target.value });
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
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    cycle(e.key === "ArrowRight" ? 1 : -1);
  }
  if (e.key === "Escape" && view() !== "grid") update({ view: "grid" });
});
window.addEventListener("message", (e) => {
  if (e.source !== get("reader").contentWindow) return;
  if (e.data === "ready") {
    ready = true;
    if (view() === "live") live();
  }
  if (e.data === "prev" || e.data === "next") cycle(e.data === "prev" ? -1 : 1);
});
if (!url.searchParams.has("view") && url.searchParams.has("variant"))
  url.searchParams.set("view", "live");
render();
