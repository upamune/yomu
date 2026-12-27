// Semantic roles are shared across all four directions, including their dark palettes.
const keys = ["A", "B", "C", "D"];
const fonts = {
  ui: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Hiragino Sans", "Yu Gothic UI", sans-serif',
  mincho:
    '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif CJK JP", "Noto Serif JP", serif',
  round:
    '"Hiragino Maru Gothic ProN", "Hiragino Sans", "Yu Gothic", sans-serif',
  mono: '"SFMono-Regular", "Menlo", "Consolas", monospace',
};
const descriptions = {
  C1: "元のCと同じく、栞は右寄り。布目と縫い目を取り、表紙の左端に細い帯を残しました。",
  C2: "朱の地に、少し角度の違う二枚の栞を重ねました。手前の一枚が、いま読んでいるページです。",
  C3: "表紙を省き、折り返したリボンだけにしました。斜めの辺とV字の切り込みが、単色でも残ります。",
  I: "開いた紙面の向こうから日が昇ります。毎朝届く朝便のための印です。",
  J: "めくる前の二枚の紙を小口から見た形です。青地に、白と水色のカーブが重なります。",
  K: "左を揃え、最後の一行を少し短くしました。行末がめくれた三本の線で段落を表しています。",
  A: "日本語の「。」を左下にひとつ。文を読み終えたところに置きました。",
  B: "引用の前と後ろだけ残し、中央に一文字ぶんの空間を取りました。",
  C: "布張りの表紙から、赤い栞が一本だけ垂れています。「あとで読む」に保存すると、一覧でも記事の右上に栞が付きます。",
  D: "紙を留める銀のクリップ。青い地に、一本の針金が重なる影を落としました。",
  H: "ページの角をつまんだ瞬間。白から黒へ、紙の裏だけを光らせました。",
};
const layoutNotes = {
  A: "新着一覧では、記事の冒頭と小さな写真を横に並べます。",
  B: "定時便を雑誌のように読みます。表題を中央に置き、最初の段落の後に写真を挟みます。",
  C: "写真を先に見せ、本文の周りに丸みをつけます。",
  D: "時刻を揃え、本文の抜粋を省いて見出しを多く表示します。",
};
const icons = Object.keys(iconNames);
const words = { A: "太字", B: "斜体", C: "丸字", D: "角字" };
const colorNames = {
  A: "朱",
  B: "生成り",
  C: "青磁",
  D: "青墨",
  E: "墨と黄",
  L: "ライム",
};
const defaults = {
  A: "AAAA",
  B: "ADAD",
  C: "BBBB",
  D: "DDDD",
  C1: "AAAA",
  C2: "CAAA",
  C3: "AAAD",
  I: "BBBB",
  J: "CDCC",
  K: "DLDD",
  H: "AEAA",
};
const roles = {
  paper: "紙面",
  ink: "本文",
  muted: "補足",
  accent: "操作・未読",
  gold: "スター",
  glow: "強調",
  rail: "サイドバー",
  list: "一覧",
  focus: "選択",
  line: "境界",
  danger: "エラー",
};
function palette(
  paper,
  ink,
  muted,
  accent,
  gold,
  glow,
  rail,
  list,
  focus,
  line,
  danger,
) {
  return {
    paper,
    ink,
    muted,
    accent,
    gold,
    glow,
    rail,
    list,
    focus,
    line,
    danger,
  };
}
const colors = {
  A: {
    light: palette(
      "#FFFFFF",
      "#1D1F24",
      "#60636A",
      "#C23019",
      "#91590B",
      "#FFE4A2",
      "#EFEEEB",
      "#F7F7F5",
      "#FBE4DD",
      "#DEDFDD",
      "#B6222B",
    ),
    dark: palette(
      "#202226",
      "#F8F7F4",
      "#BABCC1",
      "#FF9379",
      "#FFCB69",
      "#66481B",
      "#131417",
      "#191B1E",
      "#61301E",
      "#414247",
      "#FF9797",
    ),
  },
  B: {
    light: palette(
      "#FFFBF1",
      "#2E211C",
      "#69574A",
      "#AB3021",
      "#895207",
      "#F9DDA6",
      "#EDE6D8",
      "#F6F0E5",
      "#FADFD0",
      "#D6CBB5",
      "#A22433",
    ),
    dark: palette(
      "#25201D",
      "#FFF2DD",
      "#CCBAAA",
      "#FF9178",
      "#FBC768",
      "#5E401B",
      "#191512",
      "#211B17",
      "#5D342C",
      "#51443A",
      "#FF96A3",
    ),
  },
  C: {
    light: palette(
      "#F9FEF9",
      "#073F38",
      "#46655C",
      "#046555",
      "#88510C",
      "#FFDFA9",
      "#DFEFE6",
      "#EDF6EF",
      "#C4EBDB",
      "#CEE0D7",
      "#B51D36",
    ),
    dark: palette(
      "#10332F",
      "#ECFFF7",
      "#ACCEC3",
      "#78DEB9",
      "#FFBD79",
      "#69431F",
      "#082321",
      "#0B2B27",
      "#164E41",
      "#30534D",
      "#FF9E9C",
    ),
  },
  D: {
    light: palette(
      "#FFFFFF",
      "#0E182F",
      "#505E74",
      "#153FDA",
      "#805004",
      "#E0FFA8",
      "#E6EBF4",
      "#F4F7FD",
      "#D8E2FF",
      "#D0D7E4",
      "#BE2737",
    ),
    dark: palette(
      "#12192A",
      "#F3F7FF",
      "#B2C2DC",
      "#93AEFF",
      "#D3FA69",
      "#394F1B",
      "#090E1B",
      "#0F1422",
      "#293D76",
      "#303F59",
      "#FF98A2",
    ),
  },
  E: {
    light: palette(
      "#FFFFFF",
      "#141414",
      "#575756",
      "#282723",
      "#825309",
      "#FFDD65",
      "#EBEBE9",
      "#F7F7F6",
      "#FFE8A1",
      "#DCDCD9",
      "#AA2730",
    ),
    dark: palette(
      "#191919",
      "#F7F7F5",
      "#C0C0BE",
      "#F5F4EF",
      "#FFD346",
      "#705614",
      "#101010",
      "#151515",
      "#4C401E",
      "#343434",
      "#FE989E",
    ),
  },
};
colors.L = {
  light: {
    ...colors.E.light,
    focus: "#E5F9A1",
    glow: "#D8FA58",
    gold: "#55630D",
  },
  dark: {
    ...colors.E.dark,
    focus: "#37431A",
    glow: "#48581E",
    gold: "#D8FA58",
    accent: "#DCF779",
  },
};
const types = {
  A: {
    name: "ゴシック",
    family: fonts.ui,
    size: 17,
    leading: 1.88,
    measure: 36,
    weight: 710,
  },
  B: {
    name: "明朝",
    family: fonts.mincho,
    size: 18,
    leading: 2.05,
    measure: 34,
    weight: 650,
  },
  C: {
    name: "丸ゴシック",
    family: fonts.round,
    size: 17,
    leading: 1.95,
    measure: 34,
    weight: 650,
  },
  D: {
    name: "ゴシック＋等幅",
    family: fonts.ui,
    size: 16,
    leading: 1.78,
    measure: 40,
    weight: 770,
  },
};
const layouts = {
  A: { name: "標準", gutter: 16, radius: 10, line: 1.75 },
  B: { name: "雑誌", gutter: 22, radius: 2, line: 1.45 },
  C: { name: "写真", gutter: 20, radius: 20, line: 1.9 },
  D: { name: "高密度", gutter: 12, radius: 4, line: 2 },
};
const parts = {
  mark: "アイコン",
  word: "ロゴ",
  color: "配色",
  type: "書体",
  layout: "レイアウト",
};
function resolve(parts) {
  const { mark, color, type, layout } = parts;
  const { family, size, leading, measure, weight } = types[type];
  return {
    product: "yomu",
    study: parts,
    icon: { name: iconNames[mark], paperGradient: papers[mark] },
    color: colors[color],
    indicators: {
      saved: mark.startsWith("C") ? "ribbon" : "bookmark",
    },
    typography: {
      body: { family, size, lineHeight: leading, measure },
      heading: { family, weight },
      ui: { family: fonts.ui },
      time: { family: type === "D" ? fonts.mono : fonts.ui },
    },
    spacing: {
      unit: 4,
      scale: [4, 8, 12, 16, 20, 24, 32, 48],
      gutter: layouts[layout].gutter,
    },
    radius: layouts[layout].radius,
    iconStroke: layouts[layout].line,
    motion: {
      pressScale: 0.97,
      pressMs: 120,
      popoverMs: 160,
      sheetMs: 240,
      ease: [0.23, 1, 0.32, 1],
      reducedMs: 0,
    },
    target: { iosPt: 44, androidDp: 48 },
    columns: { two: 680, three: 1080 },
  };
}
function variables(t, mode) {
  const body = t.typography.body;
  return {
    ...t.color[mode],
    ribbon: mode === "dark" ? "#FF755F" : "#DC301D",
    font: t.typography.ui.family,
    body: body.family,
    clock: t.typography.time.family,
    leading: body.lineHeight,
    reading: body.size / 16 + "rem",
    measure: body.measure + "em",
    weight: t.typography.heading.weight,
    radius: t.radius + "px",
    gutter: t.spacing.gutter + "px",
    stroke: t.iconStroke,
    ease: "cubic-bezier(" + t.motion.ease.join(", ") + ")",
    press: t.motion.pressMs + "ms",
    popover: t.motion.popoverMs + "ms",
    sheet: t.motion.sheetMs + "ms",
  };
}
function cssVars(t, mode) {
  return Object.entries(variables(t, mode))
    .map(([k, v]) => "--" + k + ": " + v + ";")
    .join("\n");
}
