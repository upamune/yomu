// Eight icon studies and four layouts, shown on the original reader with ?variant=A..H.
// Run "bun prototype/identity/build.mjs" to make a portable offline file.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
      read("icons.js"),
      read("marks.js"),
      read("tokens.js"),
      read("studio.js"),
    ].join("\n"),
  );
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, source);
console.log(output);
