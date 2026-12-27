import { addons } from "storybook/manager-api";
import { create } from "storybook/theming";

import brand from "../../../packages/design/brand.json";
import tokens from "../../../packages/design/tokens.json";

const { colors } = tokens;
const { wordmark } = brand;
const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="117" height="32" viewBox="0 0 117 32">
  <rect width="32" height="32" rx="8" fill="${brand.background}"/>
  <g transform="scale(.125)">${brand.layers.map((layer) => `<path fill="${layer.color}" d="${layer.path}" />`).join("")}</g>
  <path transform="translate(40 6) scale(.38)" fill="none" stroke="${colors.ink[0]}" stroke-linecap="round" stroke-linejoin="round" stroke-width="${wordmark.strokeWidth}" d="${wordmark.path}" />
</svg>`;

addons.setConfig({
  theme: create({
    base: "light",
    brandTitle: "yomu",
    brandImage: `data:image/svg+xml,${encodeURIComponent(logo)}`,
    brandUrl: "./",
    brandTarget: "_self",
    colorPrimary: colors.link[0],
    colorSecondary: colors.link[0],
    appBg: colors.list[0],
    appBorderColor: colors.line[0],
    textColor: colors.ink[0],
    barSelectedColor: colors.link[0],
    fontBase: '-apple-system, BlinkMacSystemFont, "Hiragino Sans", sans-serif',
  }),
});
