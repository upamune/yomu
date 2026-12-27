import type { Citation, Message, Proposal, Snapshot } from "../src/lib/library";
import { citationFor } from "../src/lib/view";
import { fixture } from "../src/testing/fixture";

const sample = "サンプル AI";
const source = [
  "On Norway’s west coast, some people commute by ferry. Driving around the mountains takes an hour and a half. By boat, there’s just enough time for a coffee and a few emails.",
  "The first sailing now leaves 25 minutes earlier",
  "The winter schedule took effect this week. The first ferry now leaves at 6:15 instead of 6:40. The crossing still takes 35 minutes.",
  "On the bus outside the terminal I spotted the passenger who’d sat across from me on the ferry. The new timetable lets us catch the seven o’clock bus.",
];
export function previewLibrary(mode: string) {
  const data = fixture(mode);
  data.settings.providers = [sample];
  if (mode === "english") {
    data.articles[0].paragraphs = source;
  }
  return data;
}
interface Input {
  articleId?: string;
  articleIds?: string[];
  start?: number;
  single?: boolean;
  selection?: string;
  paragraph?: number;
  question?: string;
  thread?: string;
  title?: string;
  markdown?: string;
  citations?: Citation[];
  accept?: boolean;
  id?: string;
  pageId?: string;
}
export function sessionFor(
  library: Snapshot,
  update: (data: Snapshot) => void
) {
  return (path: string, body: Input) => {
    const article = library.articles.find(
      (row) => row.id === (body.articleId ?? body.articleIds?.[0])
    );
    if (path === "translate" && article) {
      return translation(article, body);
    }
    if (path === "chat" && article) {
      return respond(article, body);
    }
    if (path === "wiki") {
      return propose(body);
    }
    const proposal = library.proposals.find((row) => row.id === body.id);
    if (path === "approve" && proposal) {
      return approve(proposal, body);
    }
    throw new Error("この操作はアプリで利用できます。");
  };
  function respond(article: Snapshot["articles"][number], body: Input) {
    const at = Date.now();
    const ref = citationFor(article, body.paragraph ?? 0);
    const user: Message = {
      id: crypto.randomUUID(),
      thread: body.thread ?? crypto.randomUUID(),
      text: body.question ?? "",
      provider: sample,
      at,
      role: "user",
      citations: [ref],
    };
    const answer: Message = {
      ...user,
      id: crypto.randomUUID(),
      at: at + 1,
      role: "assistant",
      text:
        article.paragraphs === source
          ? "冬の始発は6時15分です。35分で対岸に着くため、7時発のバスに乗り継ぐ余裕が10分あります。"
          : "サンプル回答です。選んだ箇所を出典として Wiki に保存できます。",
    };
    if (article.paragraphs === source) {
      answer.citations = [citationFor(article, 2), citationFor(article, 3)];
    }
    update({ ...library, messages: [...library.messages, user, answer] });
    return answer;
  }
  function propose(body: Input) {
    const proposal: Proposal = {
      kind: "wiki",
      id: body.pageId ?? crypto.randomUUID(),
      before:
        library.pages.find((row) => row.id === body.pageId)?.markdown ?? "",
      after: body.markdown ?? "",
      title: body.title ?? "",
      citations: body.citations ?? [],
      warnings: [],
    };
    update({ ...library, proposals: [...library.proposals, proposal] });
    return proposal;
  }
  function approve(proposal: Proposal, body: Input) {
    const page = {
      ...proposal,
      markdown: proposal.after,
      version: 1,
      backlinks: [],
    };
    const pages = body.accept
      ? [page, ...library.pages.filter((row) => row.id !== page.id)]
      : library.pages;
    update({
      ...library,
      pages,
      proposals: library.proposals.filter((row) => row.id !== body.id),
    });
    return {};
  }
}

function translation(article: Snapshot["articles"][number], body: Input) {
  const start = body.start ?? 0;
  const lines =
    article.paragraphs === source
      ? fixture("demo").articles[0].paragraphs
      : article.paragraphs;
  return {
    start,
    paragraphs: lines.slice(start, body.single ? start + 1 : undefined),
  };
}
