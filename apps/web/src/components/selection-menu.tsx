import { Highlighter, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import { createPortal } from "react-dom";

import { op } from "../lib/library";
import type { Article } from "../lib/library";
import { selectedPassage } from "../lib/passage";
import { persistEdits } from "../lib/session";
import { useReader } from "../lib/view";

function selectionAt(root: HTMLElement | null, article: Article) {
  const passage = selectedPassage(root, article);
  const selection = window.getSelection();
  if (
    !passage ||
    !selection ||
    passage.offset < 0 ||
    passage.quote !== selection.toString().trim()
  ) {
    return;
  }
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const left = rect.left + rect.width / 2;
  const top =
    rect.bottom + 66 < window.innerHeight
      ? rect.bottom + 10
      : Math.max(8, rect.top - 58);
  return { passage, left, top };
}

export function SelectionMenu({
  article,
  root,
  onAsk,
}: {
  onAsk: (passage: NonNullable<ReturnType<typeof selectedPassage>>) => void;
  article: Article;
  root: RefObject<HTMLElement | null>;
}) {
  const { notify } = useReader();
  const [selected, setSelected] = useState<ReturnType<typeof selectionAt>>();
  useEffect(() => {
    const refresh = () => setSelected(selectionAt(root.current, article));
    const hide = () => setSelected(undefined);
    document.addEventListener("selectionchange", refresh);
    window.addEventListener("resize", hide);
    document.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("selectionchange", refresh);
      window.removeEventListener("resize", hide);
      document.removeEventListener("scroll", hide, true);
    };
  }, [article, root]);
  if (!selected) {
    return null;
  }
  const { passage, left, top } = selected;
  async function save() {
    const { paragraph, offset: start, quote, translation } = passage;
    if (quote.length > 8000 || (translation?.length ?? 0) > 65_536) {
      notify("選択範囲または訳文が長すぎます。");
      return;
    }
    const { revision } = article;
    if (
      article.highlights?.some(
        (h) =>
          h.revision === revision &&
          h.paragraph === paragraph &&
          h.start === start &&
          h.quote === quote &&
          h.translation === translation
      )
    ) {
      notify("ハイライト済みです");
      return;
    }
    const value = {
      id: crypto.randomUUID(),
      revision,
      paragraph,
      start,
      quote,
      translation,
      note: "",
      tags: [],
    };
    window.getSelection()?.removeAllRanges();
    setSelected(undefined);
    if (await persistEdits(op(article, { field: "annotation", value }))) {
      notify("ハイライトを追加しました");
    }
  }
  return createPortal(
    <fieldset
      className="selection-menu"
      aria-label="選択したテキスト"
      style={
        {
          "--selection-left": `${left}px`,
          "--selection-top": `${top}px`,
        } as CSSProperties
      }
    >
      <button
        className="selection-highlight"
        type="button"
        onPointerDown={(event) => event.preventDefault()}
        onClick={save}
      >
        <Highlighter size={16} />
        ハイライト
      </button>
      <button
        type="button"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          onAsk(passage);
          window.getSelection()?.removeAllRanges();
          setSelected(undefined);
        }}
      >
        <Sparkles size={16} />
        AIに質問
      </button>
    </fieldset>,
    document.body
  );
}
