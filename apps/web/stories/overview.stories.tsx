import { Moon, Sun } from "lucide-react";
import { useContext } from "react";

import {
  BookmarkButton,
  StarButton,
  UnreadButton,
} from "../src/components/article-buttons";
import { Commands } from "../src/components/commands";
import { Entry } from "../src/components/list";
import { Brand } from "../src/components/ui/brand";
import { Action, IconButton } from "../src/components/ui/controls";
import { KeyHint } from "../src/components/ui/shortcut";
import { op } from "../src/lib/library";
import { useReader } from "../src/lib/view";
import { Appearance } from "./appearance";
import { ExampleReader } from "./examples";
import { enqueue } from "./preview-session";
import { Palette } from "./tokens";

function Overview() {
  const { library, open, active, navigate } = useReader();
  const { dark, toggle } = useContext(Appearance);
  const items = library.articles.slice(0, 4);
  const current = active ?? items[0];
  const index = items.indexOf(current);
  function choose(i: number) {
    if (items[i]) {
      navigate({ item: items[i].id });
    }
  }
  return (
    <main className="catalog">
      <Commands
        move={(delta) => choose(index + delta)}
        back={() => choose(0)}
      />
      <header className="catalog-head">
        <Brand />
        <h1>コンポーネント</h1>
        <IconButton
          label={dark ? "ライトモード" : "ダークモード"}
          onClick={toggle}
        >
          {dark ? <Sun /> : <Moon />}
        </IconButton>
      </header>
      <div className="catalog-grid">
        <section>
          <h2>記事一覧</h2>
          {items.map((article, i) => (
            <Entry
              key={article.id}
              selected={i === index}
              article={article}
              onClick={() => choose(i)}
            />
          ))}
        </section>
        <div className="catalog-stack">
          <section>
            <div className="catalog-title">
              <h2>記事の操作</h2>
              <a
                href="./iframe.html?id=screens-workspace--bilingual&viewMode=story"
                target="_blank"
                rel="noreferrer"
              >
                対訳と AI 質問を試す ↗
              </a>
            </div>
            <div className="catalog-tools">
              <p>{current.title}</p>
              <div className="inline">
                <UnreadButton
                  active={!current.read}
                  change={(unread) =>
                    enqueue(op(current, { field: "read", value: !unread }))
                  }
                />
                <BookmarkButton
                  active={current.saved}
                  change={(saved) =>
                    enqueue(op(current, { field: "saved", value: saved }))
                  }
                />
                <StarButton
                  active={current.level === "star"}
                  change={(star) =>
                    enqueue(
                      op(current, {
                        field: "manual",
                        value: star ? "star" : "off",
                      })
                    )
                  }
                />
              </div>
            </div>
          </section>
          <section>
            <h2>ボタンとシート</h2>
            <div className="inline">
              <Action primary onClick={() => open({ kind: "search" })}>
                記事を検索 <KeyHint name="search" />
              </Action>
              <Action onClick={() => open({ kind: "taste", article: current })}>
                関心を調整 <KeyHint name="taste" />
              </Action>
              <Action onClick={() => open({ kind: "palette" })}>
                コマンド <KeyHint name="palette" />
              </Action>
            </div>
          </section>
          <section>
            <h2>基本色</h2>
            <Palette
              roles={["ink", "link", "gold", "focus", "rail", "paper"]}
            />
          </section>
        </div>
      </div>
    </main>
  );
}
export default { title: "Yomu/Overview" };
export const Catalog = {
  name: "部品一覧",
  render: () => (
    <ExampleReader initial={{ item: "a0" }}>
      <Overview />
    </ExampleReader>
  ),
};
