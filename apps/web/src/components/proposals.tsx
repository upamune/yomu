import { diffLines } from "diff";
import { ArrowUpRight } from "lucide-react";

import { title } from "../lib/library";
import type { Citation, Proposal } from "../lib/library";
import { request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { Sheet, useAction } from "./common";
import { Action } from "./ui/controls";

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
              {article ? title(article.title) : "出典"} · 段落{" "}
              {entry.paragraph + 1}
            </small>
            <span>{entry.quote}</span>
            <ArrowUpRight />
          </button>
        );
      })}
    </div>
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
    <Sheet side title="変更の確認">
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
