import { useContext } from "react";

import { Commands } from "../src/components/commands";
import { Shelf } from "../src/components/shelf";
import { Action } from "../src/components/ui/controls";
import { KeyHint } from "../src/components/ui/shortcut";
import { useReader } from "../src/lib/view";
import { Appearance } from "./appearance";
import { ExampleReader } from "./examples";

type Choice = "palette" | "keys" | "search" | "menu" | "article" | "taste";
function Open({ kind }: { kind: Choice }) {
  const { library, open } = useReader();
  const label = {
    search: "検索",
    palette: "コマンド",
    keys: "キーボード操作",
    menu: "メニュー",
    article: "記事の操作",
    taste: "関心を調整",
  }[kind];
  return (
    <Action onClick={() => open({ kind, article: library.articles[0] })}>
      {label} {kind !== "menu" && kind !== "article" && <KeyHint name={kind} />}
    </Action>
  );
}
function SheetKeys() {
  const { navigate, place, results } = useReader();
  const index = results.findIndex((row) => row.id === place.item);
  return (
    <Commands
      move={(delta) => navigate({ item: results[index + delta]?.id })}
      back={() => navigate({})}
    />
  );
}
function Example({ kind }: { kind: Choice }) {
  return (
    <ExampleReader initial={{ item: "a0" }}>
      <SheetKeys />
      <Open kind={kind} />
    </ExampleReader>
  );
}
function Aside() {
  const props = useContext(Appearance);
  return (
    <div className="catalog-aside">
      <Shelf {...props} />
    </div>
  );
}
export default { title: "Controls/Sheet", parameters: { layout: "centered" } };
export const Search = {
  name: "検索と候補",
  render: () => <Example kind="search" />,
};
export const Menu = { name: "メニュー", render: () => <Example kind="menu" /> };
export const Actions = {
  name: "記事の操作",
  render: () => <Example kind="article" />,
};
export const Taste = {
  name: "関心を調整",
  render: () => <Example kind="taste" />,
};
export const SideBar = {
  name: "サイドバー",
  parameters: { layout: "fullscreen" },
  render: () => (
    <ExampleReader initial={{ item: "a0" }}>
      <SheetKeys />
      <Aside />
    </ExampleReader>
  ),
};
export const Palette = {
  name: "コマンド",
  render: () => <Example kind="palette" />,
};
export const Keyboard = {
  name: "キーボード操作",
  render: () => <Example kind="keys" />,
};
