// C2 and the production design tokens, with a portable sample reader.
// Run "bun prototype/identity/build.mjs" to make a portable offline file.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { proposals } from "./art.mjs";
import { kit } from "./kit.mjs";
const here = dirname(fileURLToPath(import.meta.url));
const read = (path) => readFileSync(resolve(here, path), "utf8");
const output = resolve(
  process.argv[2] || resolve(here, "../../.local/yomu.html"),
);
const photos = Object.fromEntries(
  ["ferry", "facade", "cafe", "microphone"].map((name) => [
    name,
    "data:image/jpeg;base64," +
      readFileSync(resolve(here, "../images/" + name + ".jpg")).toString(
        "base64",
      ),
  ]),
);
const production = resolve(here, "../..");
const fromApp = (file) =>
  readFileSync(resolve(production, file), "utf8").trim();
const kitData = kit(here, "C2", proposals.C2);
const displays = Object.fromEntries(
  ["Default", "Dark", "TintedLight", "TintedDark"].map((mode) => [
    mode,
    "data:image/webp;base64," +
      readFileSync(resolve(here, "renders/C2-" + mode + ".webp")).toString(
        "base64",
      ),
  ]),
);
const reader = read("../index.html")
  .replace(
    /<link rel="stylesheet" href="([a-z]+\.css)">/g,
    (_, file) => "<style>" + read("../" + file) + "</style>",
  )
  .replace(/<link rel="icon"[^>]+>/, "")
  .replace(
    /<script src="(model|preferences)\.js"><\/script>/g,
    (_, name) => "<script>" + read("../" + name + ".js") + "</script>",
  )
  .replace(
    '<script src="names.js"></script>',
    () =>
      "<style>" +
      read("preview.css") +
      "</style><script>" +
      read("preview.js") +
      "</script>",
  )
  .replaceAll("images/${img[0]}.jpg", "${pictures[img[0]]}")
  .replace("const photos=[", "const pictures=PICTURE_DATA;\nconst photos=[")
  .replace("const articles=[", "let articles=[")
  .replace("const feeds=[", "let feeds=[")
  .replaceAll("localStorage.", "previewMemory.")
  .replace(
    "const m = YomuModel",
    "const previewMemory={getItem:()=>null,setItem:()=>{}}; const m = YomuModel",
  );
if (!reader.includes("PICTURE_DATA") || reader.includes("images/${img"))
  throw new Error("Reader fixture changed");
const source = read("studio.html")
  .replace("/*STYLES*/", () => read("studio.css"))
  .replace("/*APP*/", () =>
    [
      "const pictures=" + JSON.stringify(photos) + ";",
      "const readerDocument=" +
        JSON.stringify(reader).replaceAll("<", "\\u003c") +
        ";",
      "const kitData=" + JSON.stringify(kitData) + ";",
      "const displays=" + JSON.stringify(displays) + ";",
      "const mark=" + JSON.stringify(fromApp("apps/web/src/mark.svg")) + ";",
      "const brand=" + fromApp("packages/design/brand.json") + ";",
      "const tokens=" + fromApp("packages/design/tokens.json") + ";",
      read("marks.js"),
      read("studio.js"),
    ].join("\n"),
  );
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, source);
console.log(output);
