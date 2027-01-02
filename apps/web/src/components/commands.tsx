import {
  getHotkeyManager,
  useHotkeyRegistrations,
  useHotkeys,
} from "@tanstack/react-hotkeys";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKey } from "react";

import { op, safeUrl } from "../lib/library";
import type { ArticleEdit } from "../lib/library";
import { enqueue } from "../lib/session";
import {
  commands,
  groups,
  jumpNames,
  keyLabel,
  shortcuts,
} from "../lib/shortcuts";
import type { Shortcut } from "../lib/shortcuts";
import { useReader } from "../lib/view";
import type { Reader } from "../lib/view";
import { Sheet } from "./common";
import { finishArticle } from "./later";
import { KeyHint } from "./ui/shortcut";

interface Navigation {
  move: (delta: number) => void;
  back: () => void;
}
type Actions = Partial<Record<Shortcut, () => void>>;
function bindings(reader: Reader, { move, back }: Navigation) {
  const { active, open, navigate, tools } = reader;
  const result: Actions = {
    notes: () => open({ kind: "notes" }),
    research: () => open({ kind: "research" }),
    link: () => open({ kind: "add", later: true }),
    palette: () => open({ kind: "palette" }),
    keys: () => open({ kind: "keys" }),
    search: () => open({ kind: "search" }),
    next: () => move(1),
    previous: () => move(-1),
    back,
  };
  for (const view of jumpNames) {
    result[view] = () => navigate({ view });
  }
  if (!active) {
    return result;
  }
  result.memos = () => open({ kind: "memos" });
  const original = safeUrl(active.url);
  if (original) {
    result.openOriginal = () =>
      window.open(original, "_blank", "noopener,noreferrer");
  }
  if (reader.place.view === "saved" && active.saved) {
    result.finish = () => finishArticle(reader, active);
  }
  if (tools) {
    for (const key of [
      "original",
      "bilingual",
      "translated",
      "viewMenu",
      "translate",
      "ask",
      "annotate",
    ] as const) {
      result[key] = () => tools.current?.[key]();
    }
  }
  const edit = (change: ArticleEdit) => enqueue(op(active, change));
  result.save = () => edit({ field: "saved", value: !active.saved });
  result.read = () => edit({ field: "read", value: !active.read });
  result.star = () =>
    edit({ field: "manual", value: active.level === "star" ? "off" : "star" });
  result.taste = () => open({ kind: "taste", article: active });
  return result;
}
const commandNames = groups.flatMap(([, names]) => names);
function useKeys(actions: Actions, blocked: boolean) {
  const prefix = useHotkeyRegistrations().some(
    (entry) =>
      entry.kind === "sequence" &&
      entry.matchedStepCount > 0 &&
      entry.hotkey[0] === "G"
  );
  useHotkeys(
    commandNames.map((name) => {
      const hotkey = shortcuts[name];
      const action = actions[name];
      // A wrong second key cancels G without running an article command.
      const available = !prefix || Array.isArray(hotkey) || name === "palette";
      return {
        hotkey,
        callback: () => action?.(),
        options: {
          enabled: !blocked && available && Boolean(action),
          requireReset: !["previous", "next"].includes(name),
        },
      };
    }),
    { ignoreInputs: true, ignoreDefaultPrevented: true, timeout: 1400 }
  );
  useLayoutEffect(() => {
    const clear = () => getHotkeyManager().resetSequenceProgress();
    window.addEventListener("blur", clear);
    window.addEventListener("pointerdown", clear);
    return () => {
      window.removeEventListener("blur", clear);
      window.removeEventListener("pointerdown", clear);
    };
  }, []);
  return prefix;
}
function Guide() {
  return (
    <Sheet title={commands.keys}>
      <div className="key-guide">
        {groups.map(([heading, names]) => (
          <section key={heading}>
            <h3>{heading}</h3>
            {names.map((name) => (
              <div className="key-line" key={name}>
                <span>{commands[name]}</span>
                <KeyHint name={name} />
              </div>
            ))}
          </section>
        ))}
        <p>G のあとに次のキーを押すと移動します。</p>
      </div>
    </Sheet>
  );
}
function Palette({ actions }: { actions: Actions }) {
  const { active, open } = useReader();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const names = { ...commands };
  if (active?.saved) {
    names.save = "保存を解除";
  }
  if (active?.read) {
    names.read = "未読に戻す";
  }
  if (active?.level === "star") {
    names.star = "スターを外す";
  }
  const needle = query.toUpperCase().replaceAll(" ", "");
  const entries = commandNames
    .filter((name) => actions[name] && name !== "palette" && name !== "back")
    .filter((name) =>
      [names[name], keyLabel(name)].some((text) =>
        text.toUpperCase().replaceAll(" ", "").includes(needle)
      )
    );
  const current = entries[index];
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);
  function run(name: Shortcut) {
    open();
    actions[name]?.();
  }
  function onKey(event: ReactKey<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !current) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      run(current);
    } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? -1 : 1;
      setIndex((index + delta + entries.length) % entries.length);
    }
  }
  return (
    <Sheet title={commands.palette}>
      <div className="command-menu">
        <input
          ref={input}
          role="combobox"
          aria-label="コマンドを検索"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={id}
          aria-activedescendant={current && id + current}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={onKey}
          placeholder="操作名やキーで検索"
        />
        <div
          className="command-options"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- aria-activedescendant keeps typing focus in the combobox.
          role="listbox"
          aria-label="コマンド候補"
          id={id}
          ref={list}
        >
          {entries.map((name) => (
            <button
              type="button"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Each command includes a visual key binding.
              role="option"
              key={name}
              id={id + name}
              tabIndex={-1}
              aria-selected={current === name}
              className="key-line"
              onClick={() => run(name)}
            >
              {names[name]} <KeyHint name={name} />
            </button>
          ))}
        </div>
        {!current && <output>一致する操作がありません</output>}
      </div>
    </Sheet>
  );
}
export function Commands(nav: Navigation) {
  const reader = useReader();
  const actions = bindings(reader, nav);
  const prefix = useKeys(actions, Boolean(reader.panel));
  if (reader.panel?.kind === "keys") {
    return <Guide />;
  }
  if (reader.panel?.kind === "palette") {
    return <Palette actions={actions} />;
  }
  if (!prefix || reader.panel) {
    return null;
  }
  return (
    <output className="jump-hints">
      {jumpNames.map((name) => (
        <span key={name}>
          <KeyHint name={name} />
          {commands[name]}
        </span>
      ))}
    </output>
  );
}
