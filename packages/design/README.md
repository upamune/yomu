# yomu のデザインシステム

<img src="../../apps/web/src/mark.svg" alt="朱色の地に重なる2枚の栞" width="64" />　<img src="../../apps/web/src/wordmark.svg" alt="yomu" width="160" />

アプリアイコンは C2「薄紙」。ロゴは03「丸い線」の単線で描いた小文字を使用する。アプリの一覧では一辺 28 のマークと高さ 21 のロゴを 8 離す。端末登録では 40 と 30 を 12 離す。マークの下端からはみ出す `y` に合わせて、ロゴの中心をマークの高さの 6% 下げる。

## 変更の入口

- [tokens.json](tokens.json) に色・余白・角丸・文字・寸法を定義する。色はライト、ダークの順。Web の CSS、Apple の SwiftUI、Android の Compose と起動画面の値を `bun run design` で生成する。
- [brand.json](brand.json) にマークとロゴのベクターパスがある。生成される SVG と VectorDrawable を使い、端末の書体に依存しない。ロゴは現在の本文色で描く。
- ランチャー固有の設定は [Apple のレイヤー](../../apps/apple/App/AppIcon.icon) と [Android のアダプティブアイコン](../../apps/android/app/src/main/res/mipmap-anydpi/yomu.xml) にある。栞の形を変えたら両方のパスと Android の単色版も更新する。OS に角の切り抜きを任せる。
- `bun run generate` にデザイン生成を含む。生成物もコミットする。CI は再生成して差分を検査する。`node --test verification/design.test.ts` はマークの形と、文字を載せる組み合わせのコントラスト比 4.5 以上を検査する。

## 画面の組み立て

| 用途 | トークンと使い方 |
| --- | --- |
| 背景 | サイドバーは `rail`、記事一覧は `list`、選択した記事と本文は `paper`。境界は `line`、入力欄などの輪郭は `edge` |
| 文字 | 本文は `ink`、補足は `soft`、日付と説明は `dim`。見出しの太さと丸印で未読が分かるようにする |
| 操作 | `link` はリンク、主ボタン、未読、保存した栞。主ボタンの文字に `onLink`、メニューの選択面に `focus`、ポインタを載せた面に `hover` |
| 読書の印 | `gold` はスターとマーカー。`glow` は引用した段落の下地。`danger` はエラー。形とラベルでも区別する |
| 余白 | 基本は 4 単位。見出しと抜粋の間は `xs` 4、操作の間は `sm` 8、欄の間は `md` 12、記事行の内側は `lg` 16、本文の左右は `xl` 24 を基準にする。細部のみ `micro` 2 と `tight` 6、章の間は `xxl` 32 |
| 角丸 | `small` 4、入力欄・ボタン・サムネイルは `control` 8、記事行は `row` 12、シートは `sheet` 16 |
| 文字サイズ | `meta` 13、`summary` 14、`label` 15、`headline` 16、`reading` 18、`title` 22。Web は rem、Android は sp。Apple は意味に合わせた標準テキストスタイルを優先し、本文は Dynamic Type で拡大 |
| 操作領域 | タッチ対応 Web と iOS は 44、Android は 48、Mac のツールボタンは 34 を基準にする。単位は各環境の CSS px、pt、dp |

## 共通部品

| 役割 | Web | SwiftUI | Compose |
| --- | --- | --- | --- |
| マークとロゴ | [Brand](../../apps/web/src/components/ui/brand.tsx) | [YomuBrand](../../apps/apple/Sources/ReaderKit/Design.swift) | [YomuBrand](../../apps/android/app/src/main/java/app/yomu/Design.kt) |
| 操作 | [Action・IconButton](../../apps/web/src/components/ui/controls.tsx) | [IconButton](../../apps/apple/Sources/ReaderKit/Design.swift) | [Action・LinkRow・Field・Toggle](../../apps/android/app/src/main/java/app/yomu/Controls.kt) |
| 配信元、時刻、保存と印 | [ArticleMeta](../../apps/web/src/components/list.tsx) | [ArticleMeta](../../apps/apple/Sources/ReaderKit/Shelf.swift) | [ArticleMeta](../../apps/android/app/src/main/java/app/yomu/Library.kt) |

ボタンに操作名を付ける。見た目のためにリスト内の順序へ依存しない。送信中の抑止や再試行は操作側、余白や押した状態は部品側が担当する。記事の幅、端末のセーフエリア、折り目の位置は各レイアウトで計算する。

## 検討した案

| 選択 | ほかに検討した案 | 判断 |
| --- | --- | --- |
| 03 丸い線 | 01 切り込み、02 斜体 | 栞の直線と対になる、均一な太さと丸い端点の小文字 |
| 操作用の朱色を別に調整 | アイコンの赤をそのまま使う、従来の青を残す | 白地の細いリンクとダークモードで読みやすくする |
| 暖かいグレーを三段階にする | 純白一色、全面を生成りにする | 写真の色を保ち、罫線を増やさずにペインを分ける |
| 4 を基本に 2 と 6 を残す | 8 刻みのみ、画面ごとの個別指定 | 日付と配信元、未読の丸印が狭い幅にも収まる |
| 数値と図形を共有して UI は各 OS の部品を使う | 端末ごとに定義、全端末を同じ描画方式に統一 | 各 OS の文字拡大、操作領域、キーボード操作を保つ |
| 原文サイトを開くボタンは記事上部に置く | 本文末のテキストリンク、メニュー項目 | 途中まで読んだ状態でもすぐに押せる。読み上げ名は「原文を開く」とし、本文の「原文」表示と区別する |
| 操作の横にキーを添え、幅が足りないときは一覧で確認できるようにする | ホバー中だけ表示、全幅で常時表示 | 普段の操作でキーを覚えられ、狭い画面でもタップ領域が残る |
| 対訳は広い Web で左右、狭い Web とネイティブでは段落ごとに上下 | 常に左右、原文と訳文を別々にスクロール | 両言語の対応を見失わず、細い画面でも一行の長さを確保する |
| 長い記事は「続きを翻訳」で進む | 全文を自動翻訳、段落ごとに個別送信 | 1 回 80 段落かつ 4,000 UTF-16 コード単位までまとめる。推論回数を抑え、途中で読むのをやめられる。上限を超える単一段落は翻訳できない |
| 訳文を読んでいても原文を引用し、Wiki には差分承認後に反映する | 訳文を引用、回答をすぐに追記 | 手順が一つ増えるが、翻訳や回答が誤っていても元の版と段落を確認できる |
| 登録エラーのために 2 行確保し、送信中のラベルも同じ幅で配置する | エラーが出たときだけ行を挿入、送信中は文字幅に合わせる | 正常時には空きが残る。再試行ボタンの移動と矢印の揺れを防ぎ、長いエラーも省略しない |
