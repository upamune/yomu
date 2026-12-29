import { diffLines } from "diff";
import {
  ArrowUpRight,
  ChevronLeft,
  Download,
  FilePenLine,
  MessageCircle,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import type { Components } from "react-markdown";
import Markdown from "react-markdown";

import { safeUrl, title } from "../lib/library";
import type { Citation, Page, Proposal } from "../lib/library";
import { generalProviders, usePreferred, providerTitle } from "../lib/provider";
import { request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { download, Sheet, useAction } from "./common";
import { Action, IconButton } from "./ui/controls";

export function Citations({ items }: { items: Citation[] }) {
  const { articlesById, visit } = useReader();
  if (!items.length) {
    return null;
  }
  return (
    <div className="references">
      {items.map((entry, index) => {
        const article = articlesById.get(entry.articleId);
        return (
          <button
            type="button"
            className="reference"
            onClick={() => visit(entry)}
            key={index}
          >
            <small>
              [{index + 1}] {article ? title(article.title) : "出典"} · 第
              {entry.revision}版 · 段落 {entry.paragraph + 1}
            </small>
            <span>{entry.quote}</span>
            <ArrowUpRight />
          </button>
        );
      })}
    </div>
  );
}

const markdownComponents: Components = {
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: () => null,
};

export function WikiPage({ page, back }: { page: Page; back: () => void }) {
  const { library, open, navigate, notify } = useReader();
  const { busy, notice, run } = useAction();
  const links = new Set(
    Array.from(
      page.markdown.matchAll(/\[\[(?<name>[^\]]+)\]\]/gu),
      (match) => match[1]
    )
  );
  const related = library.pages.filter(
    (item) =>
      links.has(item.title) ||
      page.backlinks.includes(item.id) ||
      page.backlinks.includes(item.title)
  );
  const undo = () =>
    run(async () => {
      if (!confirm("直前の内容に戻し、新しい版として保存しますか？")) {
        return;
      }
      await request("undo", { pageId: page.id, base: page.version });
      await sync();
      notify("直前の内容に戻しました");
    });
  return (
    <>
      <div className="tools">
        <IconButton visibility="single" label="一覧に戻る" onClick={back}>
          <ChevronLeft />
        </IconButton>
        <span className="grow" />
        <IconButton
          label="前の版に戻す"
          disabled={busy || page.version < 2}
          onClick={undo}
        >
          <Undo2 />
        </IconButton>
        <IconButton
          label="Markdown を保存"
          onClick={() =>
            download(
              "wiki.md",
              new Blob([page.markdown], { type: "text/markdown" })
            )
          }
        >
          <Download />
        </IconButton>
        <IconButton
          label="このページに質問"
          onClick={() => open({ kind: "chat", page })}
        >
          <MessageCircle />
        </IconButton>
        <IconButton
          label="Wiki を編集"
          onClick={() => open({ kind: "wiki", page })}
        >
          <FilePenLine />
        </IconButton>
      </div>
      <div className="paper" key={page.id}>
        <article className="story markdown">
          <div className="byline">Wiki · 第{page.version}版</div>
          <h1>{title(page.title)}</h1>
          {notice}
          <Markdown
            skipHtml
            urlTransform={(value) => safeUrl(value) ?? ""}
            components={markdownComponents}
          >
            {page.markdown}
          </Markdown>
          {page.citations.length > 0 && <h3>出典</h3>}
          <Citations items={page.citations} />
          {related.length > 0 && <h3>関連するページ</h3>}
          {related.map((link) => (
            <button
              type="button"
              key={link.id}
              className="row"
              onClick={() => navigate({ view: "wiki", item: link.id })}
            >
              {link.title}
              <ArrowUpRight />
            </button>
          ))}
        </article>
      </div>
    </>
  );
}
const cleanHeading = (value = "") =>
  value
    .replaceAll(/[/:\\]/gu, "・")
    .trim()
    .slice(0, 150);

const noCitations: Citation[] = [];
export function Editor({
  page,
  citations = noCitations,
  text = "",
}: {
  page?: Page;
  citations?: Citation[];
  text?: string;
}) {
  const { open, library } = useReader();
  const { busy, notice, run } = useAction();
  const initial = library.articles.find(
    (row) => row.id === citations[0]?.articleId
  );
  const defaultTitle = cleanHeading(initial?.title);
  const addition = appendText(text, citations);
  const { base, heading, setHeading, body, setBody, refs, choose } = useEdit(
    page,
    citations,
    defaultTitle,
    addition
  );
  const submit = () =>
    run(async () => {
      const proposal = await request<Proposal>("wiki", {
        pageId: base?.id,
        title: heading.trim(),
        markdown: body,
        base: base?.version ?? 0,
        citations: refs,
      });
      await sync();
      open({ kind: "proposal", proposal });
    });
  return (
    <Sheet title="Wiki の編集">
      {!page && (
        <label>
          保存先
          <select
            value={base?.id ?? ""}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">新規ページ</option>
            {library.pages.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        ページ名
        <input
          maxLength={150}
          value={heading}
          onChange={(event) => setHeading(event.target.value)}
        />
      </label>
      <label>
        本文（Markdown）
        <textarea
          rows={9}
          maxLength={300_000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      </label>
      <p className="hint">別のページへのリンクは [[ページ名]] と書きます。</p>
      <Citations items={refs} />
      {generalProviders(library.settings).length > 0 && refs.length > 0 && (
        <Generate heading={heading} citations={refs} base={base} />
      )}
      {notice}
      <div className="actions">
        <Action
          primary
          onClick={submit}
          disabled={!heading.trim() || !body.trim() || busy}
        >
          差分を確認
        </Action>
      </div>
    </Sheet>
  );
}
export function Review({ proposal }: { proposal: Proposal }) {
  const { open, notify } = useReader();
  const { busy, notice, run } = useAction();
  const decide = (accept: boolean) =>
    run(async () => {
      await request("approve", { id: proposal.id, accept });
      await sync();
      open();
      notify(accept ? "変更を承認しました" : "提案を破棄しました");
    });
  return (
    <Sheet title="変更の確認">
      <h3>{title(proposal.title)}</h3>
      {proposal.warnings.map((warning, index) => (
        <p className="danger" key={index}>
          {warning}
        </p>
      ))}
      <pre className="diff">
        {diffLines(proposal.before, proposal.after).map((part, index) => {
          if (part.added) {
            return <ins key={index}>＋ {part.value}</ins>;
          }
          if (part.removed) {
            return <del key={index}>− {part.value}</del>;
          }
          return <span key={index}>{part.value}</span>;
        })}
      </pre>
      <Citations items={proposal.citations} />
      {notice}
      <div className="actions">
        <Action disabled={busy} onClick={() => decide(false)}>
          破棄
        </Action>
        <Action primary disabled={busy} onClick={() => decide(true)}>
          承認して反映
        </Action>
      </div>
    </Sheet>
  );
}

function Generate({
  heading,
  citations,
  base,
}: {
  heading: string;
  citations: Citation[];
  base?: Page;
}) {
  const { library, open } = useReader();
  const [provider, setProvider] = useState(usePreferred("wiki"));
  const { run, busy, notice } = useAction();
  const articleIds = [...new Set(citations.map((row) => row.articleId))];
  const generate = () =>
    run(async () => {
      const proposal = await request<Proposal>("wiki/generate", {
        provider,
        pageId: base?.id,
        title: heading.trim(),
        articleIds,
      });
      await sync();
      open({ kind: "proposal", proposal });
    });
  return (
    <details>
      <summary>AI で編集案を作成</summary>
      <p>
        出典記事 {articleIds.length}{" "}
        件の最新版と保存先のページを指定した接続先に送ります。書きかけの本文は送信しません。
      </p>
      <label>
        接続先
        <select
          value={provider}
          onChange={(event) => setProvider(event.target.value)}
        >
          {!provider && (
            <option disabled value="">
              接続先を選択
            </option>
          )}
          {generalProviders(library.settings).map((item) => (
            <option key={item} value={item}>
              {providerTitle(library.settings, "wiki", item)}
            </option>
          ))}
        </select>
      </label>
      {articleIds.length > 50 && (
        <p className="hint">
          出典が 50 件を超えるページは手動で編集してください。
        </p>
      )}
      <Action
        disabled={
          busy || !provider || !heading.trim() || articleIds.length > 50
        }
        onClick={generate}
      >
        案を作成して比較
      </Action>
      {notice}
    </details>
  );
}

function appendText(text: string, citations: Citation[]) {
  return text || citations[0]?.quote || "";
}
function useEdit(
  page: Page | undefined,
  citations: Citation[],
  defaultTitle: string,
  addition: string
) {
  const { library } = useReader();
  const existing = (item?: Page) =>
    [item?.markdown, addition].filter(Boolean).join("\n\n");
  const targets = (item?: Page) => [...(item?.citations ?? []), ...citations];
  const [base, setBase] = useState(page);
  const [heading, setHeading] = useState(page?.title ?? defaultTitle);
  const [body, setBody] = useState(existing(page));
  const [refs, setRefs] = useState(targets(page));
  function choose(id: string) {
    const next = library.pages.find((row) => row.id === id);
    if (
      body !== existing(base) &&
      !confirm("書きかけの本文を置き換えますか？")
    ) {
      return;
    }
    setBase(next);
    setHeading(next?.title ?? defaultTitle);
    setBody(existing(next));
    setRefs(targets(next));
  }
  return { base, heading, setHeading, body, setBody, refs, choose };
}
