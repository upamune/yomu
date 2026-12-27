// Assemble one self-contained handoff per icon. Artwork uses the central
// 72dp of a 108dp adaptive icon, so 256 artwork units occupy 2/3 of the canvas.
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const xmlns = 'xmlns:android="http://schemas.android.com/apk/res/android"';
function vector(layers, mono) {
  const paths = layers
    .filter((l) => !mono || l.mono)
    .map(
      (l) =>
        `    <path android:fillColor="${mono ? "#FFFFFF" : l.color}" android:pathData="${mono ? l.mono : l.path}" />`,
    )
    .join("\n");
  return `<vector ${xmlns} android:width="108dp" android:height="108dp" android:viewportWidth="384" android:viewportHeight="384">
  <group android:translateX="64" android:translateY="64">
${paths}
  </group>
</vector>\n`;
}
export function kit(root, key, { layers, background }) {
  const dir = mkdtempSync(join(tmpdir(), "yomu-art-"));
  try {
    cpSync(join(root, "composer", key + ".icon"), join(dir, "Yomu.icon"), {
      recursive: true,
      filter: (path) => !path.endsWith(".DS_Store"),
    });
    const res = join(dir, "android", "res");
    function file(type, name, content) {
      mkdirSync(join(res, type), { recursive: true });
      writeFileSync(join(res, type, name + ".xml"), content);
    }
    file(
      "values",
      "yomu",
      '<resources><color name="yomu_background">' +
        background +
        "</color></resources>\n",
    );
    file("drawable", "yomu_foreground", vector(layers, false));
    file("drawable", "yomu_monochrome", vector(layers, true));
    file(
      "mipmap-anydpi-v26",
      "yomu",
      `<adaptive-icon ${xmlns}>
  <background android:drawable="@color/yomu_background" />
  <foreground android:drawable="@drawable/yomu_foreground" />
  <monochrome android:drawable="@drawable/yomu_monochrome" />
</adaptive-icon>\n`,
    );
    return execFileSync("zip", ["-Xqr", "-", "Yomu.icon", "android"], {
      cwd: dir,
    }).toString("base64");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
