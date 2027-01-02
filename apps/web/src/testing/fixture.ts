import cafe from "../../../../prototype/images/cafe.jpg";
import facade from "../../../../prototype/images/facade.jpg";
import ferry from "../../../../prototype/images/ferry.jpg";
import microphone from "../../../../prototype/images/microphone.jpg";
// Dev-only fixtures. The production build removes the dynamic import and all demo media.
import type {
  Article,
  IssueTopic,
  Snapshot,
  Source,
  SyntaxSpan,
} from "../lib/library";

const images = [ferry, microphone, undefined, facade, cafe];
const rows = [
  [
    0,
    "07:12",
    "フィヨルドを渡る、35分の通勤",
    "ノルウェーの西海岸では、フェリーで職場に通う人がいる。対岸の町まで車なら山を迂回して1時間半。船なら、コーヒーを飲んでメールを返すうちに着く。",
    "始発が25分早くなった",
    "今週から冬のダイヤに切り替わり、始発が午前6時40分から6時15分に変わった。海を渡る時間は、これまでと同じ35分だ。",
    "港の先に停まっていたバスに乗り込むと、さっき船で向かいに座っていた人がいた。新しいダイヤなら、7時発のこのバスに間に合う。",
    "冬の始発は6時40分から6時15分へ、25分早まりました。乗船時間は引き続き約35分です。",
    "冬の航路",
  ],
  [
    1,
    "06:50",
    "ポッドキャストの無音をどこまで詰めるか",
    "3人で収録した15分の会話から、沈黙の長さだけが違う2つの音源を作った。通勤中のイヤホンで聴き比べると、印象の違いは予想以上だった。",
    "残す間、切る間",
    "残したのは、答えを探す間と笑う直前の息。マイクを直す音が入った空白は短くした。",
    "無音を一律に詰めると、考え込んだ末の答えも即答に聞こえる。最後に会話の前後を含めて聴き直すことにした。",
    "答えを探す間と笑う直前の息は残し、機材の調整で生じた空白だけを短くしました。",
    "会話の編集",
  ],
  [
    2,
    "06:35",
    "Foldable UI で読書位置を復元する",
    "画面を開くと行幅が変わる。スクロール量をそのまま復元すると、さっきまで読んでいた一行が画面の外に出てしまう。",
    "どこを記録するか",
    "端末を閉じる前に、画面の先頭に見えている段落の識別子と、その中の文字位置を記録する。開いた後の行幅で、同じ文字が見えるようにスクロールする。",
    "同じ方法で、端末の回転や文字サイズの変更にも対応できる。",
    "段落の識別子と文字位置を保持し、幅が変わった後もその文字から読み続けられるようにします。",
    "読書位置の復元",
  ],
  [
    3,
    "06:18",
    "曲面のファサードと窓のリズム",
    "コペンハーゲンの通りを歩くと、等間隔の窓が並ぶ建物の前で足が止まった。角を曲がっても窓の列が続いている。",
    "同じ窓が違って見える",
    "壁のカーブに沿って窓の向きが少しずつ変わる。正面から見ると一枚ずつ同じ幅の窓が、端に行くほど細く見える。",
    "撮影位置を決めるまでに、通りを二往復した。",
    "窓は同じ幅でも、壁の曲面に沿って見る角度が変わるため、端ほど細く見えます。",
    "窓と曲面",
  ],
  [
    4,
    "05:48",
    "ニューハウンで雨宿り",
    "運河沿いのテラスに明かりがともる頃、急に雨が降り出した。折り畳みの傘を閉じて、一番近くのカフェに入る。",
    "運河沿いの席",
    "店の奥は夕食の予約で埋まっていた。外には大きなパラソルとヒーターがあって、コーヒーだけでも座れた。",
    "雨が上がってからも、隣のテーブルではカードゲームが続いていた。",
    "運河沿いのテラスにはパラソルとヒーターがあり、コーヒーだけでも座れました。",
    "ニューハウンのカフェ",
  ],
  [
    5,
    "04:32",
    "冬の風を10年分のデータで見る",
    "風速のピークを週ごとに重ねると、毎年同じ頃に風の強い日が集中している。観測所の外ではどうだろう。",
    "窓からの観測",
    "日付と風向き、窓から見えた木の揺れを一行で残した。数字を測った日は、その値も書き添えている。",
    "観測所のデータと並べてみると、風向きの影響がよく分かる。",
    "日付、風向き、木の揺れと、測った日には計測値も記録しています。",
    "冬の観測",
  ],
  [
    2,
    "02:08",
    "遅れて届く記事とフィードの時刻",
    "配信元の時刻が昨日のまま、新しい記事が届いた。朝の一覧を公開時刻で区切ると、この記事はどこにも載らない。",
    "何を境にするか",
    "取り込みが確定した順に番号を振り、前回の最後の番号より大きいものを次の便に入れた。",
    "記事の横には配信元の公開時刻を残した。",
    "取り込みの確定順を使えば、公開日が古い記事も次の便に含められます。",
    "フィードの集計",
  ],
  [
    3,
    "00:15",
    "地下鉄のサインを歩いて試す",
    "駅の案内表示を実際の大きさに印刷して、乗り換え通路の壁に貼ってみた。",
    "歩く速度で読めるか",
    "ホームを降りて最初の曲がり角まで、歩きながら路線名と方向を判別できるか試した。",
    "遠くから読めたのは、余白を最も広く取った案だった。",
    "実寸で印刷し、歩いたまま路線名と方向が読めるかを確認しました。",
    "案内サイン",
  ],
  [
    3,
    "11:58",
    "旅の記憶を一枚の地図に",
    "港から書店までの道を、記憶だけを頼りに描いてみた。",
    "描き残したもの",
    "建物を全部描くと、かえって迷う。曲がり角の時計と、パン屋の青い日除けだけを目印にする。",
    "次にこの街を訪れたら、同じ道を歩くつもりだ。",
    "時計と青い日除けを目印にして、書店までの道を描きました。",
    "旅の地図",
  ],
  [
    2,
    "09:15",
    "オフラインで読むためのキャッシュ設計",
    "港で記事を開き、電波の届かない船内で続きを読もうとした。",
    "先に保存する範囲",
    "最新の見出しと、しおりを付けた記事の本文だけを端末に残すことにした。",
    "通信が戻ったら、船内で付けた印を同期する。",
    "最新の見出しと保存済みの本文を先に端末に置きます。",
    "圏外での読書",
  ],
  [
    0,
    "18:02",
    "港のカフェ、年末の営業日",
    "港に戻ると、いつものカフェのドアに年末年始の営業日が貼り出されていた。",
    "今年の最終日",
    "年内は29日の午後4時まで。年明けは5日の午前9時から扉を開ける。",
    "来年も、窓際の席から船を眺めたい。",
    "年内は29日16時まで、年始は5日9時に営業を再開します。",
    "港のカフェ",
  ],
  [
    1,
    "16:10",
    "夕暮れの港をステレオで録る",
    "フェリーが出ていった後、水面に向けてマイクを置いた。",
    "録音の位置",
    "風を避けるために、石垣の陰にあたる階段まで二段降りた。",
    "水面の揺れに合わせて、古いロープがきしんでいた。",
    "石垣の陰で風を避け、水面とロープの音を録りました。",
    "港の録音",
  ],
] as const;

export const codeExamples = [
  "Check departures in order and return the first ferry we can still catch.",
  "def next_ferry(times, now):\n    for time in times:\n        if time >= now:\n            return time\n\n    return None",
  "After the last ferry, fetch tomorrow’s timetable.",
  "curl 'https://example.test/timetable/departures?from=Hiroshima&to=Matsuyama&date=tomorrow&sort=departure'",
  "The results are sorted by departure time.",
];

// Host output for the Python and shell examples. Storybook has no host.
const pythonSpans: SyntaxSpan[] = [
  [0, 3, 0],
  [4, 14, 1],
  [15, 20, 4],
  [22, 25, 4],
  [32, 35, 0],
  [41, 43, 0],
  [59, 61, 0],
  [67, 69, 0],
  [87, 93, 0],
  [104, 110, 0],
  [111, 115, 3],
];
const shellSpans: SyntaxSpan[] = [
  [0, 4, 1],
  [5, 105, 2],
];

function stress(article: Article, n: number) {
  const headings = [
    "クラウドネイティブ基盤の移行に伴うデータ同期と障害時の復旧方針の見直しについて、開発者コミュニティからのお知らせ（2026 年冬季第 3 回定例会）",
    "bartholomew.fitzgerald@northwind-industries-holdings.example.com",
    " ",
    "🦊",
    "<b>書式</b> & 読み方",
    "تاريخ العمارة الحديثة في اليابان",
  ];
  const odd =
    "https://docs.example.org/research/advanced-computation-and-digital-infrastructure-in-transportation-during-the-winter-season?revision=2026-12-24#passengers";

  return {
    ...article,
    title: headings[n] ?? article.title,
    published:
      [
        Date.now() + 86_400_000,
        Date.now() + 3_600_000,
        Date.now() - 86_400_000 * 365 * 4,
        0,
      ][n] ?? article.published,
    paragraphs: [
      odd,
      ...codeExamples,
      ...article.paragraphs,
      ...Array.from({ length: 24 }, () => article.paragraphs[2]),
    ],
    codeBlocks: { 2: "python", 4: "" },
    syntax: { 2: pythonSpans, 4: shellSpans },
    tags: [
      "customer-feedback-from-enterprise-onboarding",
      ...Array.from({ length: 11 }, (_, i) => `第${i}章`),
    ],
    image: n === 0 ? `${location.origin}/missing-photo.png` : article.image,
    level: "star" as const,
    read: false,
    saved: true,
    memos: [
      {
        id: "sample",
        kind: "saved" as const,
        createdAt: 1_700_000_000_000,
        text: "設計の検討で気になった。".repeat(90).slice(0, 1000),
      },
    ],
  };
}
const rowTags = ["航路", "暮らし", "開発"];
function level(n: number) {
  if (n === 0) {
    return "star";
  }
  return n === 2 ? "highlight" : "off";
}
function sampleArticle(article: Article, mode: string, n: number): Article {
  if (mode === "video" && n === 0) {
    return {
      ...article,
      saved: true,
      source: "YouTube",
      title: "島を結ぶ朝の便",
      url: "https://www.youtube.com/watch?v=example0001",
      image: undefined,
      memos: [
        {
          id: "sample",
          kind: "saved" as const,
          createdAt: 1_700_000_000_000,
          text: "旅行の計画中に気になった。\n来月のダイヤ変更を確認する。",
        },
      ],
      video: { starts: [0, 83], language: "ja", automatic: false },
      paragraphs: [
        "朝の一便が出航するまで、港の様子をお伝えします。",
        "来月からは、通学に間に合うように出発が十分早まります。",
      ],
    };
  }
  if (mode === "sections" && n === 0) {
    return {
      ...article,
      title: "Crossing the inland sea",
      source: "Passage",
      image: new URL(ferry, document.baseURI).href,
      paragraphs: [
        "There are two ways to reach the island before noon.",
        "The morning ferry",
        "The first boat leaves at seven. The crossing takes thirty minutes.",
        "Finding the pier",
        "Look for the blue flag outside the station.",
        "On the way home",
        "Check the timetable before you leave the harbour.",
      ],
      headings: { 1: 2, 3: 3, 5: 2 },
      inserts: [
        {
          before: 3,
          kind: "photo",
          url: new URL(ferry, document.baseURI).href,
          label: "朝のフェリー",
          caption: "港を出る朝の便",
        },
        {
          before: 3,
          kind: "transcript",
          label: "船内放送",
          lines: [
            "0:00 ご乗船ありがとうございます。",
            "0:07 まもなく出航します。",
          ],
        },
        {
          before: 7,
          kind: "details",
          label: "乗り換えのご案内",
          lines: ["北側の桟橋をご利用ください。"],
        },
      ],
    };
  }
  if (mode === "code" && n === 0) {
    return {
      ...article,
      title: "次の出航時刻を見つける",
      source: "Stack Notes",
      image: undefined,
      paragraphs: codeExamples,
      codeBlocks: { 1: "python", 3: "" },
      syntax: { 1: pythonSpans, 3: shellSpans },
    };
  }
  return mode === "worst" ? stress(article, n) : article;
}

const worstHeading =
  "クラウドネイティブ基盤の移行に伴うデータ同期と障害時の復旧方針の見直しについて、開発者コミュニティからのお知らせ（2026 年冬季第 3 回定例会）";

function briefingTopics(mode: string, unread: Article[]): IssueTopic[] {
  const ids = new Set(unread.map((article) => article.id));
  const pick = (articleIds: string[]) =>
    articleIds.filter((articleId) => ids.has(articleId));
  if (!unread.length) {
    return [];
  }
  if (mode === "one") {
    return [
      {
        kind: "lead",
        title: "朝のフェリーに乗る前に読む、35分の通勤の話",
        summary:
          "ノルウェーの西海岸では、フェリーで職場に通う人がいます。冬のダイヤ変更で始発は25分早まりました。",
        articleIds: pick(["a0"]),
      },
    ];
  }
  if (mode === "worst") {
    return [
      {
        kind: "lead",
        title: `${worstHeading}と、${worstHeading}`,
        summary:
          "長い見出しと複数の購読先が並ぶ朝の確認用データです。bartholomew.fitzgerald@northwind-industries-holdings.example.com のように折り返しの難しい文字列も含みます。",
        articleIds: pick(["a0", "a1", "a2", "a3"]),
      },
      {
        kind: "interest",
        title: `関心のある話題：${worstHeading}（続き）`,
        summary:
          "同じ話題に複数の購読先から記事が届いたとき、代表的な1本と関連する記事をまとめてたどれます。",
        articleIds: pick(["a2", "a3", "a7", "a8"]),
      },
      {
        kind: "update",
        title: "続報：冬のダイヤと港のカフェ、年末年始の営業日",
        summary:
          "以前に取り上げた話題の続報です。始発の時刻と、港のカフェの営業日を確認できます。",
        articleIds: pick(["a4", "a5"]),
      },
      {
        kind: "discover",
        title:
          "新しい発見：🦊 <b>書式</b> & 読み方、تاريخ العمارة الحديثة في اليابان",
        summary:
          "本文だけでは分かりにくい、記号や多言語の見出しが並ぶ確認用の話題です。",
        articleIds: pick(["a9", "a11"]),
      },
    ];
  }
  return [
    {
      kind: "lead",
      title: "通勤の音と読書を整える、ポッドキャストの間合いと読書位置の復元",
      summary:
        "通勤中に聴くポッドキャストは、答えを探す間や笑う直前の息を残すと自然に聞こえる。折りたたみ端末では、幅が変わっても同じ文字から読み続けられるよう、段落と文字位置を記録する。",
      articleIds: pick(["a1", "a2"]),
    },
    {
      kind: "interest",
      title: "雨の日の港で、コーヒーを飲みながら長居できる場所",
      summary:
        "ニューハウンのカフェは、パラソルとヒーターのある外席ならコーヒーだけでも座れます。",
      articleIds: pick(["a4"]),
    },
    {
      kind: "discover",
      title: "曲面の窓がつくる、同じ幅でも違って見えるリズム",
      summary: "コペンハーゲンの建物を歩いて気づいた、窓の向きと見え方の話。",
      articleIds: pick(["a3"]),
    },
  ];
}

function sampleEpisode(article: Article, mode: string): Article {
  if (mode === "interview") {
    const paragraphs = Array.from(
      { length: 90 },
      (_item, k) =>
        `${k % 2 ? "Alex Lee" : "伊藤 海"}　${k + 1}区間。 ${article.paragraphs.slice(2).join(" ")}`
    );
    return {
      ...article,
      paragraphs,
      title: "海峡を渡る人たちと小さな船の話",
      episode: {
        audio: "https://example.org/interview.wav",
        duration: 5400,
        starts: paragraphs.map((_item, k) => k * 60),
        chapters: Array.from({ length: 18 }, (_item, k) => ({
          start: k * 300,
          title:
            k === 1
              ? "Letters from the harbour, questions and reflections"
              : `第${k + 1}区間`,
        })),
      },
      played: 300,
    };
  }

  return {
    ...article,
    episode: {
      audio: "https://example.org/ferry.wav",
      duration: 80,
      starts: [0, 20, 40, 60],
      chapters: [
        { start: 0, title: "出発" },
        { start: 40, title: "乗り場" },
        { start: 70, title: "到着" },
      ],
      description: "(00:40) 乗り場\nhttps://example.org/port",
      noteLinks: {
        0: [
          { start: 1, end: 6, seconds: 40 },
          { start: 12, end: 36 },
        ],
      },
    },
    played: 20,
  };
}

function publishedAt(
  stamp: Date,
  time: string,
  index: number,
  n: number
): number {
  const [hh, mm] = time.split(":").map(Number);
  const d = new Date(stamp);
  d.setHours(hh, mm, 0, 0);
  if (n > 7) {
    d.setDate(d.getDate() - 1);
  }
  d.setDate(d.getDate() - Math.floor(index / rows.length) * 2);
  return d.getTime();
}

function isRead(mode: string, worst: boolean, n: number): boolean {
  if (mode === "one" || worst) {
    return false;
  }
  return n === 0 || n > 4;
}

function quotedArticle(article: Article): Article {
  return {
    ...article,
    source: "X",
    title: "Ocean Routes (@routes)",
    image: undefined,
    saved: true,
    reading: { at: article.published, parallel: true },
    paragraphs: [
      "Check the new departure time.",
      "We will sail at eight.\n\nPlease arrive ten minutes early.",
    ],
    quotedPost: {
      paragraph: 1,
      name: "Ferry Office",
      handle: "harbour",
      id: "456",
    },
    rss: {
      provider: "mock",
      status: "ready",
      translation: [
        "出発時刻をご確認ください。",
        "朝8時に出港します。\n\n10分前までにお越しください。",
      ],
    },
  };
}

function variantArticle(article: Article, mode: string, n: number): Article {
  if (mode === "quote" && n === 0) {
    return quotedArticle(article);
  }
  if (n === 0 && ["podcast", "interview"].includes(mode)) {
    return sampleEpisode(article, mode);
  }
  return sampleArticle(article, mode, n);
}

export function fixture(mode: string): Snapshot {
  const counts: Record<string, number> = { empty: 0, one: 1, huge: 1000 };
  const count = Object.hasOwn(counts, mode) ? counts[mode] : rows.length;
  const worst = mode === "worst";
  const labels = worst
    ? [
        "Science, Technology, Engineering and Mathematics Review International",
        "J",
        "👩🏽‍💻 Đặng Thị Ngọc Hân",
        "مكتبة العلوم والثقافة",
        " ",
        "Orbit",
      ]
    : ["Passage", "Waveform", "Stack Notes", "Forma", "City Guide", "Orbit"];
  const sources: Source[] = labels.slice(0, count).map((label, index) => ({
    id: `s${index}`,
    title: label,
    folder: index === 2 ? "開発" : "",
    muted: false,
    blocked: false,
    status: "正常",
    render: false,
    url: `https://example.org/feed/${index}`,
    icon:
      worst && index === 0 ? `${location.origin}/missing-icon.png` : undefined,
  }));
  const stamp = new Date();
  const articles = Array.from({ length: count }, (_, index): Article => {
    const n = index % rows.length;
    const [i, time, heading, lead, sub, body, more] = rows[n];
    const article: Article = {
      id: `a${index}`,
      sourceId: `s${i}`,
      source: labels[i],
      title: heading,
      url: `https://example.org/${index}`,
      image: images[n] && new URL(images[n], document.baseURI).href,
      published: publishedAt(stamp, time, index, n),
      paragraphs: [lead, sub, body, more],
      revision: 1,
      tags: [rowTags[i] ?? "暮らし"],
      read: isRead(mode, worst, n),
      saved: i === 2,
      muted: false,
      level: level(n),
      manual: "inherit",
      score: 85,
      reason: "航路の「読みたい」",
      version: 1,
    };
    return variantArticle(article, mode, n);
  });
  const unread = articles.filter((article) => !article.read);
  const issueTopics = briefingTopics(mode, unread);
  const at = new Date(stamp);
  at.setHours(7, 30, 0, 0);
  let summary: string;
  if (worst) {
    summary =
      "長い見出しと複数の購読先が並ぶ朝の確認用データです。bartholomew.fitzgerald@northwind-industries-holdings.example.com のように折り返しの難しい文字列も含みます。";
  } else if (mode === "one") {
    summary = "朝のフェリー通勤についての1本をまとめました。";
  } else {
    summary = `フィヨルドの通勤で聴くポッドキャストの間合い、折りたたみ端末での読書位置、雨の日の港のカフェ、曲面の窓。朝の30分に読める${unread.length}本をまとめました。`;
  }
  return {
    cursor: 1,
    reset: true,
    deleted: [],
    sources,
    articles,
    messages: [],
    deliveries: [],
    proposals: [],
    issues:
      unread.length && issueTopics.length
        ? [
            {
              id: "i",
              at: at.getTime(),
              title: "朝のブリーフィング",
              summary,
              generated: true,
              topics: issueTopics,
              items: unread.map((article) => ({
                articleId: article.id,
                title: article.title,
                revision: article.revision,
              })),
            },
          ]
        : [],
    settings: {
      days: 21,
      enabled: true,
      providers: worst ? ["mock"] : [],
      searches: [],
      times: ["07:30"],
      weekdays: [1, 2, 3, 4, 5],
      zone: "Asia/Tokyo",
      email: { enabled: false, mode: "edition", filter: "picks" },
      webhook: { enabled: false, mode: "instant", filter: "stars" },
    },
  };
}
