import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function source(path: string): string {
  return readFileSync(new URL("../" + path, import.meta.url), "utf8");
}

const tokens = JSON.parse(source("packages/design/tokens.json"));
const brand = JSON.parse(source("packages/design/brand.json"));

function luminance(hex: string) {
  assert.match(hex, /^#[0-9a-f]{6}$/i);
  const [r, g, b] = [1, 3, 5].map((start) => {
    const s = parseInt(hex.slice(start, start + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

for (const mode of [0, 1]) {
  test(`reader text contrast in ${mode === 0 ? "light" : "dark"} mode`, () => {
    function check(fg: string, bg: string) {
      const a = luminance(tokens.colors[fg][mode]);
      const b = luminance(tokens.colors[bg][mode]);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= 4.5, `${fg} on ${bg}: ${ratio}`);
    }
    for (const surface of ["paper", "rail", "list", "focus", "hover"]) {
      for (const text of ["ink", "soft", "dim", "link", "gold", "danger"]) {
        check(text, surface);
      }
    }
    check("onLink", "link");
    check("ink", "glow");
  });
}

test("C2 launcher layers match the in-app mark", () => {
  const foreground = source(
    "apps/android/app/src/main/res/drawable/yomu_foreground.xml",
  );
  for (const [index, name] of ["back", "front"].entries()) {
    const layer = brand.layers[index];
    assert.ok(foreground.includes(layer.path));
    assert.ok(foreground.includes(layer.color));
    assert.ok(
      source(`apps/apple/App/AppIcon.icon/Assets/${name}.svg`).includes(
        layer.path,
      ),
    );
  }
});

test("code colours are distinct and legible on the reader block in each theme", () => {
  const palette = JSON.parse(source("packages/design/syntax.json"));
  for (const [i, mode] of ["light", "dark"].entries()) {
    const colors = palette.map((tone: Record<string, string>) => tone[mode]);
    assert.equal(new Set(colors).size, palette.length);
    for (const color of colors) {
      const a = luminance(color);
      const b = luminance(tokens.colors.list[i]);
      assert.ok(
        (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5,
        color,
      );
    }
  }
});
