import type { Citation, Message, Proposal, Snapshot } from "../src/lib/library";
import { citationFor } from "../src/lib/view";
import { fixture, codeExamples } from "../src/testing/fixture";

const sample = "回答例";
const source = [
  "On Norway’s west coast, some people commute by ferry. Driving around the mountains takes an hour and a half. By boat, there’s just enough time for a coffee and a few emails.",
  "The first sailing now leaves 25 minutes earlier",
  "The winter schedule took effect this week. The first ferry now leaves at 6:15 instead of 6:40. The crossing still takes 35 minutes.",
  "On the bus outside the terminal I spotted the passenger who’d sat across from me on the ferry. The new timetable lets us catch the seven o’clock bus.",
];
export function previewLibrary(mode: string, later = false) {
  const data = fixture(mode);
  data.settings.providers = [sample];
  data.settings.models = { [sample]: ["demo-fast", "demo-long"] };
  if (mode === "worst") {
    data.settings.providers.push("ollama-cloud", "plamo");
    data.settings.models["ollama-cloud"] = ["deepseek-v4.1-flash:1214-cloud"];
    data.settings.models.plamo = ["plamo-3.0-translate"];
    data.settings.reasoningLevels = {
      "deepseek-v4.1-flash:1214-cloud": ["none", "low", "high", "max"],
    };
  }
  const [, example] = data.articles;
  if (mode === "demo" && example) {
    example.highlights = [
      {
        id: "passage",
        revision: example.revision,
        paragraph: 0,
        start: 0,
        quote: example.paragraphs[0].slice(0, 23),
        note: "次の収録で試す",
        tags: ["音声", "編集"],
      },
    ];
  }
  if (mode === "english") {
    data.articles[0].paragraphs = source;
  }
  if (later) {
    data.settings.later = { minimum: 80, provider: sample };
    for (const [index, row] of data.articles.entries()) {
      row.saved = index < 3;
    }
    const [article] = data.articles;
    article.reading = {
      at: article.published,
      score: 87,
      brief: {
        provider: sample,
        status: "ready",
        summary:
          "冬の始発が25分早まり、フェリーで対岸に着いてから7時のバスに乗り継げるようになった。",
        topics: ["ノルウェー", "交通"],
        questions: [
          "始発は何時になりましたか？",
          "バスの発車まで何分ありますか？",
        ],
      },
    };
  }
  return data;
}
interface Input {
  url?: string;
  later?: Snapshot["settings"]["later"];
  rss?: Snapshot["settings"]["rss"];
  ai?: Snapshot["settings"]["ai"];
  articleId?: string;
  articleIds?: string[];
  start?: number;
  single?: boolean;
  evidence?: Citation[];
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
    switch (path) {
      case "later": {
        return saveLater(body);
      }
      case "settings": {
        return saveSettings(body);
      }
      case "evidence": {
        return evidence(library, body);
      }
      case "wiki": {
        return propose(body);
      }
      default: {
        break;
      }
    }
    return readOrApprove(path, body);
  };
  function readOrApprove(path: string, body: Input) {
    const article = findArticle(library, body);
    if (path === "translation-jobs" && article) {
      return translation(article, body);
    }
    if (path === "chat" && article) {
      return respond(article, body);
    }

    const proposal = library.proposals.find((row) => row.id === body.id);
    if (path === "approve" && proposal) {
      return approve(proposal, body);
    }
    throw new Error("この操作はアプリで利用できます。");
  }
  function saveSettings(body: Input) {
    const { settings: previous } = library;
    const {
      ai = previous.ai,
      rss = previous.rss,
      later = previous.later,
    } = body;
    const settings = { ...previous, ai, rss, later };
    update({ ...library, settings });
    return settings;
  }
  function saveLater(body: Input) {
    const saved = library.articles.find((row) => row.url === body.url);
    if (!saved) {
      throw new Error("デモでは一覧にある記事の URL を指定してください。");
    }
    update({
      ...library,
      articles: library.articles.map((row) =>
        row.id === saved.id ? { ...row, saved: true } : row
      ),
    });
    return saved;
  }
  function respond(article: Snapshot["articles"][number], body: Input) {
    const at = Date.now();
    const ref = body.evidence?.[0] ?? citationFor(article, body.paragraph ?? 0);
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

const translationExamples = new Map([
  [
    "There are two ways to reach the island before noon.",
    "午前中に島へ渡る方法は二つある。",
  ],
  ["The morning ferry", "朝のフェリー"],
  [
    "The first boat leaves at seven. The crossing takes thirty minutes.",
    "始発は朝7時。島までは30分ほどかかる。",
  ],
  ["Finding the pier", "乗り場までの道順"],
  [
    "Look for the blue flag outside the station.",
    "駅を出たら、青い旗を目印に進む。",
  ],
  ["On the way home", "帰りの便"],
  [
    "Check the timetable before you leave the harbour.",
    "港を離れる前に帰りの時刻表を確認しておく。",
  ],
  [codeExamples[0], "出航時刻を順番に調べて、今から乗れる最初の便を返します。"],
  [codeExamples[2], "最終便の後は翌日の時刻表を取得します。"],
  [codeExamples[4], "結果は出航時刻の早い順に並びます。"],
]);
function translation(article: Snapshot["articles"][number], body: Input) {
  const start = body.paragraph ?? 0;
  const lines =
    article.paragraphs === source
      ? fixture("demo").articles[0].paragraphs
      : article.paragraphs.map((text) => translationExamples.get(text) ?? text);
  return {
    start,
    id: "preview",
    status: "ready",
    done: lines.length,
    total: lines.length,
    paragraphs: lines.slice(
      start,
      body.paragraph === undefined ? undefined : start + 1
    ),
  };
}

function evidence(library: Snapshot, body: Input) {
  const citations = library.articles
    .flatMap((a) => {
      const index = a.paragraphs.findIndex((p) =>
        p.includes(body.question ?? "")
      );
      return index === -1 ? [] : [citationFor(a, index)];
    })
    .slice(0, 6);
  return { citations };
}
function findArticle(library: Snapshot, body: Input) {
  const id =
    body.articleId ?? body.articleIds?.[0] ?? body.evidence?.[0]?.articleId;
  return library.articles.find((a) => a.id === id);
}
