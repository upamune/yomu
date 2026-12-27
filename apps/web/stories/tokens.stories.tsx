import { Palette, Specimens } from "./tokens";

export default {
  title: "Yomu/Tokens",
  decorators: [
    (Story: () => React.ReactNode) => (
      <main className="catalog">
        <Story />
      </main>
    ),
  ],
};
export const Colors = {
  name: "色",
  render: () => (
    <>
      <h2>紙面と境界</h2>
      <Palette roles={["paper", "list", "rail", "line", "edge", "hover"]} />
      <h2>文字と操作</h2>
      <Palette roles={["ink", "soft", "dim", "link", "onLink", "focus"]} />
      <h2>印とエラー</h2>
      <Palette roles={["gold", "glow", "danger"]} />
    </>
  ),
};
export const Spacing = {
  name: "余白と角丸",
  render: () => (
    <>
      <h2>余白</h2>
      <Specimens group="space" />
      <h2>角丸</h2>
      <Specimens group="radius" />
    </>
  ),
};
export const Type = {
  name: "文字サイズ",
  render: () => (
    <>
      <h2>文字サイズ</h2>
      <Specimens group="type" />
    </>
  ),
};
