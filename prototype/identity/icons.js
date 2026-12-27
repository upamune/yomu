// Icon studies. Artwork is drawn in a 256 unit square, before the OS mask.
const iconNames = {
  A: "句点",
  B: "かぎ括弧",
  C: "栞",
  D: "クリップ",
  E: "一服",
  F: "米印",
  G: "マッチ",
  H: "ページの端",
};
const papers = {
  A: ["#FF523C", "#EA301D", "#CF1F11"],
  B: ["#373739", "#222224", "#131314"],
  C: ["#F7F2E7", "#E9E4D7", "#D7D1C3"],
  D: ["#497DFF", "#1453E6", "#0733B7"],
  E: ["#32846F", "#116151", "#054A41"],
  F: ["#FFDC56", "#FFC432", "#FAB21D"],
  G: ["#323745", "#1B1E2A", "#0D0F18"],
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
const spot = (name, colors, cx, cy, r) =>
  `<radialGradient id="${name}" cx="${cx}" cy="${cy}" r="${r}">${stops(colors)}</radialGradient>`;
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
const komejirushi = `<path d="M57 75 75 57 128 110 181 57 199 75 146 128 199 181 181 199 128 146 75 199 57 181 110 128Z"/>
 <circle cx="128" cy="63" r="15"/><circle cx="128" cy="193" r="15"/>
 <circle cx="63" cy="128" r="15"/><circle cx="193" cy="128" r="15"/>`;
function drawing(k) {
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
    case "E":
      return `
 <defs>
 ${spot("cup", ["#947B61", "#CFBDA6", "#FFFDF6"], 0.38, 0.28, 0.66)}
 ${spot(
   "coffee",
   [
     [0, "#251208"],
     [0.76, "#311309"],
     [0.9, "#59220D"],
     [0.97, "#A6531B"],
     [1, "#48220A"],
   ],
   0.53,
   0.52,
   0.49,
 )}
 ${shadow("ceramic", 10, 11, 0.41, -5, "#031B14")}
 ${lin("handle", ["#FFF", "#EDE8DE", "#B2ABA1"], 0.35, 1)}
 ${lin("rim", ["#FFFEFB", "#F3F0E7"])}
 </defs>
 ${grain(0.14)}
 <g filter="url(#ceramic)" transform="rotate(-35 120 134)">
 <rect x="174" y="115" width="58" height="38" rx="19" fill="none" stroke="url(#handle)" stroke-width="16"/>
 <circle cx="120" cy="134" r="80" fill="url(#rim)"/>
 <circle cx="120" cy="134" r="71" fill="url(#cup)"/>
 <circle cx="120" cy="134" r="63" fill="url(#coffee)"/>
 <g fill="#F2B36B"><circle cx="156" cy="89" r="2.2"/><circle cx="161" cy="94" r="2.7"/><circle cx="150" cy="86" r="1.3"/><circle cx="163" cy="99" r="1.2"/></g>
 <path d="M65 132a55 55 0 0 0 45 56A83 83 0 0 1 65 132" fill="#FFDFBA" opacity=".4"/>
 </g>`;
    case "F":
      return `<defs>${shadow("ink", 1.15, 2, 0.58, 0, "#FFFAD1")}
 ${lin("note", ["#412811", "#201409"])}</defs>
 <g filter="url(#ink)" fill="url(#note)">
 ${komejirushi}</g>`;
    case "G":
      return `
 <defs>${shadow("match", 7, 7, 0.7, -6)}
 ${lin(
   "wood",
   [
     [0, "#977059"],
     [0.26, "#C69673"],
     [0.33, "#FED7A9"],
     [0.66, "#FFDFB2"],
     [1, "#B28461"],
   ],
   1,
   0,
 )}
 ${spot("phosphor", ["#FF8555", "#F94A23", "#D0210D", "#720600"], 0.53, 0.27, 0.69)}
 </defs>
 ${grain(0.24)}
 <g filter="url(#match)"><g transform="translate(-1 1) rotate(39 128 128)">
 <path d="M117 83h22v147h-22z" fill="url(#wood)"/>
 <path d="M117 230h22l-1 2h-21z" fill="#805334"/>
 <path d="M123 115v107m10-84v44" stroke="#784220" opacity=".19"/>
 <path id="head" d="M128 28c17 0 22 16 22 33 0 16-6 33-22 33s-22-17-22-33c0-17 5-33 22-33" fill="url(#phosphor)"/>
 <clipPath id="tip-edge"><use href="#head"/></clipPath><g clip-path="url(#tip-edge)">${grain(0.53, ".4")}</g>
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
function appIcon(k, mask = "square") {
  return (
    '<img class="tile" alt="" src="data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(iconSource(k, mask)) +
    '">'
  );
}
