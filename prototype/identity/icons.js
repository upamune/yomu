// Icon studies. Artwork is drawn in a 256 unit square, before the OS mask.
const previous = {
  A: "句点",
  B: "かぎ括弧",
  C: "栞",
  D: "クリップ",
  H: "ページの端",
};
const fresh = Object.keys(proposals);
const iconNames = {
  ...Object.fromEntries(fresh.map((k) => [k, proposals[k].name])),
  ...previous,
};
const papers = {
  ...Object.fromEntries(
    fresh.map((k) => [k, [proposals[k].background, proposals[k].background]]),
  ),
  A: ["#FF523C", "#EA301D", "#CF1F11"],
  B: ["#373739", "#222224", "#131314"],
  C: ["#F7F2E7", "#E9E4D7", "#D7D1C3"],
  D: ["#497DFF", "#1453E6", "#0733B7"],
  H: ["#FFFFFF", "#F6F5F3", "#D3D2CF"],
};
const stops = (list) =>
  list
    .map((s, i) => {
      const [offset, color, opacity] = Array.isArray(s)
        ? s
        : [i / (list.length - 1), s];
      return `<stop offset="${offset}" stop-color="${color}" stop-opacity="${opacity ?? 1}"/>`;
    })
    .join("");
const lin = (name, colors, x2 = 0, y2 = 1, x1 = 0, y1 = 0) =>
  `<linearGradient id="${name}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops(colors)}</linearGradient>`;
const shadow = (name, blur, y, opacity, x = 0, color = "#000000") =>
  `<filter id="${name}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB"><feDropShadow dx="${x}" dy="${y}" stdDeviation="${blur}" flood-opacity="${opacity}" flood-color="${color}"/></filter>`;
const grain = (amount, freq = ".75") =>
  `<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="3" stitchTiles="stitch" seed="24"/><feColorMatrix type="saturate" values="0"/></filter><rect width="256" height="256" opacity="${amount}" filter="url(#grain)" style="mix-blend-mode:multiply"/>`;
const stamp = (d, light) => `<defs>
${lin("stamp", light ? ["#FFFDF9", "#FFF8E9"] : ["#43311A", "#2C1C08"])}
${shadow("lip", 1.1, 1.8, 0.26, 0, light ? "#280700" : "#FFFECA")}
</defs>
<path d="${d}" transform="translate(0 ${light ? 1.5 : 2})" fill="${light ? "#985445" : "#FFF9A7"}" opacity=".45"/>
<path d="${d}" fill-rule="evenodd" fill="url(#stamp)" filter="url(#lip)"/>`;
function drawing(k) {
  if (proposals[k])
    return proposals[k].layers
      .map((l) => `<path d="${l.path}" fill="${l.color}"/>`)
      .join("");
  switch (k) {
    case "A":
      return `
 ${shadow("ring", 2.1, 2.7, 0.25, 0, "#9A1505")}
 ${lin("ceramic", ["#FFFFFF", "#FFF6EF", "#FFE3D4"])}
 <circle cx="104" cy="151" r="45" stroke="#AB2110" stroke-width="31" fill="none" transform="translate(0 2)" opacity=".42"/>
 <circle cx="104" cy="151" r="45" stroke="url(#ceramic)" stroke-width="31" fill="none" filter="url(#ring)"/>`;
    case "B":
      return stamp(
        "M50 47H135Q137 47 137 49V75Q137 77 135 77H77V135Q77 137 75 137H48Q46 137 46 135V51Q46 47 50 47ZM206 209H121Q119 209 119 207V181Q119 179 121 179H179V121Q179 119 181 119H208Q210 119 210 121V205Q210 209 206 209Z",
        true,
      );
    case "C":
      return `
 <defs>
  <pattern id="linen" patternUnits="userSpaceOnUse" width="3" height="3">
   <path d="M0 .4H3M.5 0V3" stroke="#FFF" stroke-width=".7" opacity=".42"/>
   <path d="M0 2.1H3M2.1 0V3" stroke="#87643F" stroke-width=".6" opacity=".22"/>
  </pattern>
  ${lin(
    "spine",
    [
      [0, "#000", 0.13],
      [0.13, "#FFF", 0.13],
      [0.43, "#FFF", 0.03],
      [0.55, "#836A47", 0.17],
      [0.64, "#4B3B26", 0.27],
      [0.69, "#6B573D", 0.2],
      [0.82, "#FFF", 0.45],
      [1, "#FFF", 0],
    ],
    1,
    0,
  )}
  ${lin(
    "tape",
    [
      [0, "#A52211"],
      [0.037, "#E33A21"],
      [0.08, "#BE200F"],
      [0.19, "#DC2814"],
      [0.67, "#F2351C"],
      [0.9, "#EB3119"],
      [0.95, "#CE2114"],
      [0.98, "#F84820"],
      [1, "#A82713"],
    ],
    1,
    0,
  )}
  ${lin("satin", [
    [0, "#640500", 0.6],
    [0.08, "#851000", 0.13],
    [0.23, "#FF9D67", 0.22],
    [0.62, "#540000", 0.09],
    [0.92, "#480000", 0.01],
    [1, "#560000", 0.28],
  ])}
  <pattern id="threads" width="3" height="2.5" patternUnits="userSpaceOnUse"><path d="M0 0H3" stroke="#450000" stroke-width=".6" opacity=".23"/></pattern>
  ${shadow("ribbon", 4, 3, 0.29, -2, "#301400")}
  ${shadow("tip", 8, 8, 0.32, -4, "#47331F")}
  <path id="strip" d="M137-5H202V181L169.5 154 137 181Z"/>
 </defs>
 ${grain(0.26)}
 <path opacity=".54" fill="url(#linen)" d="M0 0h256v256H0z"/>
 <path fill="url(#spine)" d="M0 0h48v256H0z"/>
 <path filter="url(#tip)" fill="#8C745C" opacity=".65" d="M139 122h61v59l-30-26-31 26Z"/>
 <g filter="url(#ribbon)"><use href="#strip" fill="url(#tape)"/><use href="#strip" fill="url(#satin)"/><use href="#strip" opacity=".65" fill="url(#threads)"/></g>`;
    case "D":
      return `
 <defs>${shadow("wire", 5, 5, 0.43, -2, "#040F44")}
 ${lin(
   "metal",
   [
     [0, "#C9D3E6"],
     [0.08, "#FFF"],
     [0.19, "#C1D0E9"],
     [0.28, "#FFFFFF"],
     [0.44, "#EAF2FD"],
     [0.59, "#B9C7DE"],
     [0.74, "#F6FCFF"],
     [0.86, "#E7EEFA"],
     [1, "#A1ABC2"],
   ],
   0.3,
   1,
 )}
 <path id="bent" d="M119 153V85c0-17 26-17 26 0v87c0 36-55 36-55 0V78c0-55 82-55 82 0v90"/></defs>
 ${grain(0.08)}
 <g filter="url(#wire)">
 <g transform="translate(-6 6) rotate(35 128 128)" stroke-linecap="round" fill="none">
 <use href="#bent" stroke="#142968" stroke-width="16" transform="translate(.5 1.2)"/>
 <use href="#bent" stroke="#A5B5D0" stroke-width="14.5"/>
 <use href="#bent" stroke="url(#metal)" stroke-width="12.5" transform="translate(-.6 -.9)"/>
 <use href="#bent" stroke="#FFF" stroke-width="3.8" transform="translate(-2 -3)" opacity=".91"/>
 </g></g>`;
    case "H":
      return `
 <defs>
 ${lin("under", ["#181819", "#303032", "#09090A"], 0.7, 1)}
 ${lin(
   "roll",
   [
     [0, "#29292C"],
     [0.25, "#77787E"],
     [0.45, "#BDBCBC"],
     [0.7, "#F3F2ED"],
     [0.84, "#FFF"],
     [1, "#C2C1BE"],
   ],
   0.91,
   0.84,
   0.27,
   0.2,
 )}
 ${shadow("fold", 7, 8, 0.65, 4)}
 </defs>
 <path d="M-4 208Q163 207 260 44V260H-4Z" fill="url(#under)"/>
 <path d="M-12 209C77 209 172 205 266 31C200 108 139 93 96 92C90 141 47 183-12 209Z" fill="url(#roll)" filter="url(#fold)"/>
 ${grain(0.1)}`;
  }
}
function iconSource(key, mask = "square") {
  const r = mask === "circle" ? 128 : mask === "bleed" ? 0 : 57;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="1024" height="1024">
 <defs>${lin("paper", papers[key])}<clipPath id="edge"><rect width="256" height="256" rx="${r}"/></clipPath></defs>
 <g clip-path="url(#edge)"><rect width="256" height="256" fill="url(#paper)"/>${drawing(key)}
 <rect x="1" y="1" width="254" height="254" rx="${Math.max(0, r - 1)}" fill="none" stroke="#FFF" stroke-opacity=".12" stroke-width="2"/></g></svg>`;
}
// The themed Android preview and export both use the single-colour outline.
function silhouette(k, color = "black") {
  return proposals[k].layers
    .filter((l) => l.mono)
    .map((l) => `<path d="${l.mono}" fill="${color}"/>`)
    .join("");
}
function monoSource(k, theme) {
  const [bg, fg] =
    theme === "dark" ? ["#313C37", "#B2EBD0"] : ["#CEEEDC", "#183F34"];
  const content = theme
    ? `<clipPath id="mask"><circle cx="128" cy="128" r="128"/></clipPath><g clip-path="url(#mask)"><rect width="256" height="256" fill="${bg}"/>${silhouette(k, fg)}</g>`
    : silhouette(k);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 256 256">${content}</svg>`;
}
function appIcon(k, shape = mask(), theme = mode()) {
  let src;
  if (proposals[k] && (shape === "square" || shape === "tinted")) {
    src =
      previews[k][
        shape === "tinted"
          ? theme === "dark"
            ? "TintedDark"
            : "TintedLight"
          : theme === "dark"
            ? "Dark"
            : "Default"
      ];
  } else {
    const art =
      shape === "mono" && proposals[k]
        ? monoSource(k, theme)
        : iconSource(k, shape === "mono" ? "circle" : shape);
    src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(art);
  }
  return `<img class="tile" src="${src}" alt="">`;
}
