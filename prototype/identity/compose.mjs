// Render the same foreground paths used in the web and monochrome trials.
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { proposals } from "./art.mjs";
const dir = dirname(fileURLToPath(import.meta.url));
const tool = join(
  execFileSync("xcode-select", ["-p"], { encoding: "utf8" }).trim(),
  "../Applications/Icon Composer.app/Contents/Executables/ictool",
);
const color = (hex) =>
  "extended-srgb:" +
  hex
    .slice(1)
    .match(/../g)
    .map((n) => (parseInt(n, 16) / 255).toFixed(5))
    .join(",") +
  ",1.00000";
const colors = {
  C1: [
    ["#434346", "#FF422D"],
    ["#6D6D6D", "#FFFFFF"],
  ],
  C2: [
    ["#FC482D", "#FFEAE1"],
    ["#A4A4A4", "#FFFFFF"],
  ],
  C3: [
    ["#A52C25", "#FF533A"],
    ["#A0A0A0", "#FFFFFF"],
  ],
  I: [
    ["#FC5429", "#F9F4E7"],
    ["#BDBDBD", "#FFFFFF"],
  ],
  J: [
    ["#205AEC", "#89D8FF"],
    ["#A6A6A6", "#FFFFFF"],
  ],
  K: [["#D7FB57"], ["#FFFFFF"]],
};

for (const [key, { background, layers }] of Object.entries(proposals)) {
  const icon = join(dir, "composer", key + ".icon");
  mkdirSync(join(icon, "Assets"), { recursive: true });
  const groups = layers.map(({ name, color: ink, path }, i) => {
    writeFileSync(
      join(icon, "Assets", name + ".svg"),
      `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 256 256"><path fill="${ink}" d="${path}"/></svg>\n`,
    );
    return {
      name,
      layers: [
        {
          name,
          "image-name": name + ".svg",
          "fill-specializations": [
            { value: { solid: color(ink) } },
            { appearance: "dark", value: { solid: color(colors[key][0][i]) } },
            {
              appearance: "tinted",
              value: { solid: color(colors[key][1][i]) },
            },
          ],
        },
      ],
    };
  });
  const data = {
    fill: { solid: color(background) },
    groups: groups.reverse(),
    "supported-platforms": { squares: "shared" },
  };
  writeFileSync(join(icon, "icon.json"), JSON.stringify(data, null, 2) + "\n");
  const render = join(dir, "renders");
  mkdirSync(render, { recursive: true });
  for (const rendition of ["Default", "Dark", "TintedLight", "TintedDark"]) {
    execFileSync(tool, [
      icon,
      "--export-image",
      "--output-file",
      join(render, key + "-" + rendition + ".png"),
      "--platform",
      "iOS",
      "--rendition",
      rendition,
      "--width",
      "384",
      "--height",
      "384",
      "--scale",
      "1",
      "--design-generation",
      "27",
      "--tint-color",
      "0.52",
      "--tint-strength",
      "0.5",
    ]);
    const raster = join(render, key + "-" + rendition);
    execFileSync("cwebp", [
      "-quiet",
      "-metadata",
      "icc",
      "-q",
      "95",
      raster + ".png",
      "-o",
      raster + ".webp",
    ]);
    unlinkSync(raster + ".png");
  }
}
