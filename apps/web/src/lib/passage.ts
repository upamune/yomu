import type { Article } from "./library";

function localSelection(root: HTMLElement | null) {
  const range = window.getSelection();
  if (
    !range?.rangeCount ||
    range.isCollapsed ||
    !root?.contains(range.anchorNode) ||
    !root.contains(range.focusNode)
  ) {
    return;
  }
  return range;
}
// A range in a translated passage always cites the underlying source paragraph.
export function selectedPassage(root: HTMLElement | null, article: Article) {
  const range = localSelection(root);
  if (!range || !root) {
    return;
  }
  const selected = range.getRangeAt(0);
  const node = selected.startContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const start = element?.closest<HTMLElement>("[data-index]");
  if (!start) {
    return;
  }
  const paragraph = Number(start.dataset.index);
  const original = article.paragraphs[paragraph];
  const text = selected.toString().trim();
  const translated = selectedTranslation(element, selected, text);
  if (translated) {
    return { ...translated, value: original, paragraph };
  }
  return selectedSource(root, selected, article, start, paragraph);
}
function selectedTranslation(
  element: Element | null,
  range: Range,
  quote: string
) {
  const line = element?.closest<HTMLElement>('[data-translated="true"]');
  if (line && quote && line.contains(range.endContainer)) {
    const translation = line.textContent;
    return {
      translation,
      quote,
      offset: quoteOffset(range, line, translation, quote),
    };
  }
}
function selectedSource(
  root: HTMLElement,
  selected: Range,
  article: Article,
  start: HTMLElement,
  paragraph: number
) {
  const original = article.paragraphs[paragraph];
  const text = selected.toString().trim();
  const value =
    text && original?.includes(text)
      ? text
      : sourceRange(root, selected, article) || original;
  if (value) {
    return {
      value,
      quote: value,
      translation: undefined,
      paragraph,
      offset: quoteOffset(selected, start, original, value),
    };
  }
}
function quoteOffset(
  selected: Range,
  start: HTMLElement,
  original: string,
  value: string
) {
  const raw = selected.toString();
  const prefix = selected.cloneRange();
  prefix.selectNodeContents(start);
  prefix.setEnd(selected.startContainer, selected.startOffset);
  const offset = prefix.toString().length + raw.length - raw.trimStart().length;
  return original.startsWith(value, offset) ? offset : original.indexOf(value);
}
function sourceRange(root: HTMLElement, range: Range, article: Article) {
  const pieces = [...root.querySelectorAll<HTMLElement>("[data-paragraph]")]
    .filter((node) => range.intersectsNode(node))
    .map((node) => {
      const text = article.paragraphs[Number(node.dataset.paragraph)];
      if (node.dataset.translated === "true") {
        return text;
      }
      const piece = range.cloneRange();
      if (!node.contains(range.startContainer)) {
        piece.setStart(node, 0);
      }
      if (!node.contains(range.endContainer)) {
        piece.setEnd(node, node.childNodes.length);
      }
      return piece.toString();
    });
  const result = pieces.join("\n");
  return article.paragraphs.join("\n").includes(result) ? result : "";
}
export function currentParagraph(root: HTMLElement | null) {
  if (!root) {
    return 0;
  }
  const { top } = root.getBoundingClientRect();
  const visible = [...root.querySelectorAll<HTMLElement>("[data-index]")].find(
    (node) => node.getBoundingClientRect().bottom > top
  );
  return Number(visible?.dataset.index ?? 0);
}
