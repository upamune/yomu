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
  const start =
    selected.startContainer.parentElement?.closest<HTMLElement>("[data-index]");
  if (!start) {
    return;
  }
  const paragraph = Number(start.dataset.index);
  const original = article.paragraphs[paragraph];
  const text = range.toString().trim();
  const value =
    text && original?.includes(text)
      ? text
      : sourceRange(root, selected, article) || original;
  if (value) {
    return { value, paragraph };
  }
}
function sourceRange(root: HTMLElement, range: Range, article: Article) {
  const pieces = [...root.querySelectorAll<HTMLElement>("[data-paragraph]")]
    .filter((node) => range.intersectsNode(node))
    .map((node) => {
      const text = article.paragraphs[Number(node.dataset.paragraph)];
      if (node.dataset.translated === "true") {
        return text;
      }
      const start =
        range.startContainer === node.firstChild ? range.startOffset : 0;
      const end =
        range.endContainer === node.firstChild ? range.endOffset : undefined;
      return text.slice(start, end);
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
