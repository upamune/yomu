import type { ReadingBrief } from "../../../../packages/contracts/api";

// Synthetic text only. Keep the content identical across all three layouts.
const sample = {
  provider: "mock",
  status: "ready",
  summary:
    "一行直すたびに全体のビルドが走る原因は、全ライブラリが参照するバージョン情報だった。実行ファイルだけが参照するように変えると、再ビルドは二つのモジュールで済んだ。",
  topics: ["増分ビルド", "依存関係", "コンパイル時間"],
  questions: [
    "一行の変更が全体に影響したのはなぜ？",
    "バージョン情報はどこに移した？",
  ],
} satisfies ReadingBrief;

const long = {
  ...sample,
  summary: `${
    sample.summary
  }リリース用のクリーンビルドだけを測っても、開発中に何度も繰り返す「編集して、実行して、確かめる」時間は分からない。そこで、作業用のブランチで表示文言だけを変え、どのモジュールのキャッシュが無効になるかを記録した。ビルドのたびに更新される情報を実行ファイルへ移すと、ライブラリの大半は前回の結果を使えるようになった。変更の前後で同じ編集を繰り返し、計測自体がビルドに影響しないことも確かめた。`,
  topics: [...sample.topics, "ContinuousIntegrationBuildConfiguration", "Rust"],
  questions: [
    "クリーンビルドを基準にしていたときに見えていなかった、普段の編集からテストまでの待ち時間を、チームで再現できる形で測るにはどうすればいい？",
    "共有ライブラリからビルド情報を取り除いた後も、リリース済みのバイナリを追跡できるのはなぜ？",
    "計測環境は？",
  ],
} satisfies ReadingBrief;

export const readings = {
  demo: {
    title: "Where Build Time Goes",
    source: "Compiler Notes",
    brief: sample,
  },
  long: {
    title:
      "Where Build Time Goes When Every Change Invalidates the Dependency Graph",
    source:
      "Notes from the Developer Infrastructure & Build Systems Working Group",
    brief: long,
  },
};

export const copy = [
  [
    "I changed a single word in an error message. By the time the tests started, I had forgotten what I was trying to check.",
    "エラーメッセージの一語を変えただけだった。テストが始まる頃には、何を確かめたかったのか忘れていた。",
  ],
  [
    "We had a chart for build times. It looked great. Every point on it measured a clean build, something I almost never did on my laptop.",
    "ビルド時間のグラフは好調だった。ただし測っていたのは、手元のパソコンではめったにしないクリーンビルドばかりだった。",
  ],
  [
    "So I picked one ordinary edit and made it over and over. This time I wrote down the name of every module the compiler touched.",
    "そこで、よくある編集を一つ選んで何度も繰り返した。今度はコンパイラが処理したモジュール名をすべて書き留めた。",
  ],
  [
    "The surprise was a small file generated at the start of every build. It held the version number and a timestamp.",
    "意外なことに、原因はビルドの最初に生成される小さなファイルだった。バージョン番号とタイムスタンプが入っていた。",
  ],
  [
    "Every library imported that file, even though the only thing that ever printed the version was the command line tool.",
    "どのライブラリもそのファイルを参照していた。実際にバージョンを表示するのはコマンドラインツールだけなのに。",
  ],
  [
    "We moved that import to the executable. The release still knew exactly which revision it came from. The libraries no longer needed to know.",
    "その参照を実行ファイル側に移した。リリースに使ったリビジョンは引き続き分かる。ライブラリはもう知る必要がない。",
  ],
  [
    "When I changed the message again, two modules rebuilt. The rest of the graph stayed quiet.",
    "もう一度メッセージを変更すると、再ビルドされたのは二つのモジュールだけだった。ほかの依存先はそのままだった。",
  ],
  [
    "The clean build chart did not move. This time, I was happy about that.",
    "クリーンビルドのグラフは変わらなかった。今回は、それがうれしかった。",
  ],
] as const;
