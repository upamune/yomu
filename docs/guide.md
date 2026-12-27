# yomu の使い方と開発環境

## Mac で使う

Apple Silicon の Mac に Nix、Xcode と Apple Development 署名、Ollama アプリとその CLI を用意し、このリポジトリで次を実行します。

```sh
nix develop -c mise run mac:install
```

`~/Applications/yomu.app` が開き、初回はこの Mac を自動で登録します。更新もアプリを終了して同じコマンドを実行します。ライブラリと設定は残ります。

- `L` で記事の URL を貼り、「あとで読むに追加」で保存します。サイトを購読する場合は「購読」タブで「フィードを探す」を押し、候補を選んで登録します。タブを切り替えても入力した URL は残ります。別のリーダーから移すときは「購読を移行する（OPML）」の「ファイルを読み込む」を使います。
- `G` → `S` で保存した記事を開き、`E` で読み終えて次へ進みます。自動追加と要約の変更は `⌘ ,` の「あとで読む」から行います。
- 初回は `qwen2.5:1.5b` をダウンロードします（約 986 MB）。AI を使う間は Ollama を起動しておきます。Ollama なしで導入する場合は `YOMU_LOCAL_OLLAMA_MODEL='' nix develop -c mise run mac:install` とします。固定記事だけで実モデルを試すには `nix develop -c node verification/local-ollama.mjs` を使います。
- ログイン時にこのユーザーの LaunchAgent が API と [Web 版](http://127.0.0.1:43189/) を起動します。ブラウザーの登録には Mac アプリの「登録端末」から使い切りコードを発行します。ほかの端末からは接続できません。
- データは `~/Library/Application Support/yomu-local/` にあります。`library.sqlite` と鍵は公開せず、バックアップの際は停止後にディレクトリ全体を保管してください。端末の認証情報はログインキーチェーンに保存します。
- `nix develop` 内で `mise run mac:status` は起動確認、`mac:stop` は常駐の停止と自動起動の解除、`mac:start` はその再開です。端末登録をやり直す場合は `mise run mac:pair` で新しいコードを手元の端末に発行し、サーバーに `http://127.0.0.1:43189` を指定します。

ローカル版は RSS と公開 HTML を取得します。JavaScript の隔離実行、メールと Webhook の配信は含みません。スリープ中やログアウト中は巡回が止まります。

### 取り込みの上限

- OPML は 2 MiB、フォルダは 16 階層、項目は 1,000 個、配信元は 50 件までです。超える場合はファイルを分けてください。1 回の移行で合計 1,000 記事まで取り込みます。残りの枠に収まらない配信元は登録せず、失敗件数に含めます。
- 1 回の巡回では 500 記事、記事データの合計は 4 MiB までです。本文は 1 記事 256 KiB、500 段落までで、各段落は UTF-16 で 16,384 単位までです。
- 保存できる記事は配信元ごとに 2,500 件、ライブラリ全体で 10,000 件までです。改訂前の内容を含む記事の版は合計 50,000 件、96 MiB までです。データベース全体の容量はこれより大きくなります。
- 巡回時に上限を超えると、その回の変更を取り消し、配信元を「要確認」にして自動巡回を止めます。既存の記事やハイライトは削除しません。取り込み量が減ったら配信元を再設定します。保存上限に達した場合、購読の停止だけでは空きは増えません。

### 契約中の AI を使う

[Codex](https://developers.openai.com/codex/auth/) は ChatGPT で、[Claude Code](https://code.claude.com/docs/en/authentication) は Claude の契約アカウントで、[Antigravity](https://antigravity.google/docs/cli/headless/) は Google アカウントでログインします。Google の個人向け接続には [Gemini CLI からの移行先](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals)の `agy` を使います。

ログイン後に yomu を終了し、`nix develop -c mise run mac:install` を実行します。インストーラーが [既知の場所](../infra/macos/agent.py) にある CLI を登録します。質問、翻訳、Wiki、保存時の要約で接続先を選べます。初回の自動要約はローカルの Ollama で、Ollama を導入しなければオフです。更新時は設定を引き継ぎます。

| 表示名 | コマンド | インストール時の指定 |
| --- | --- | --- |
| ChatGPT | `codex` | `YOMU_CODEX_CLI` |
| Claude | `claude` | `YOMU_CLAUDE_CLI` |
| Gemini | `agy` | `YOMU_AGY_CLI` |

パスは絶対パス、無効化は空文字を指定します。Gemini の既定モデルは `gemini-4-neon-low` です。`agy models` で利用可能なモデルを確認し、必要なら `YOMU_GEMINI_MODEL` で変更します。CLI を更新した場合も、同じパスなら yomu は再インストール不要です。

[OpenBot の接続先ごとの実装](https://github.com/openbot-hub/openbot/blob/ea6164cf1b11f0a09022cb6771ff7218be637b96/src/backend/agent/provider-runtime.ts)を参考に、yomu は各 CLI を依頼ごとに起動します。選択した範囲や質問、引き継ぐ履歴が提供元に送られます。契約の利用上限と CLI 側の履歴・データ保持設定が適用されます。yomu はログイン情報を読み出したり、エラー時に別の接続先へ転送したりしません。利用できないときは同じ Mac ユーザーで該当の CLI のログインを確認してください。

手元で確認するには、表にある CLI のうち使いたいものの環境変数に絶対パスを設定して `nix develop -c node verification/local-subscriptions.mjs` を実行します。接続先ごとに架空の時刻表で 3 回の推論を行います。通常の CI は模擬接続です。

## まず画面を見る

Apple Silicon の macOS または Linux の x86-64 / arm64 で、Nix と Git を使います。初回はネットワーク接続が必要です。

```sh
git clone https://github.com/upamune/yomu.git
cd yomu
nix develop -c mise run dev
```

[サンプル記事を開く](http://127.0.0.1:3000/?data=demo) と、データを送信せずにレイアウトを試せます。下端の切り替えで、長い見出し、空、1 件、1,000 件も確認できます。デモと実データは別です。本番ビルドからはデモを外しています。

部品や画面を試すには別のターミナルで `nix develop -c mise run storybook` で [Storybook](http://127.0.0.1:6006/) を起動します。[英語の記事](http://127.0.0.1:6006/iframe.html?id=screens-workspace--bilingual&viewMode=story) ではあらかじめ用意した訳と回答を使い、Wiki の承認まで試せます。再読み込みで元に戻ります。

### 開発環境

リポジトリのルートで **`nix develop`** を実行すると、開発用シェルに入ります。以降の `mise` コマンドはこの中で実行します。コマンドを一つだけ実行する場合は `nix develop -c mise run ci` のように指定します。Flakes が無効な環境では `nix --extra-experimental-features 'nix-command flakes' develop` を使えます。

- [flake.lock](../flake.lock) で nixpkgs を固定し、Node.js・Bun の版が [mise.toml](../mise.toml) と一致することを検査します。mise 自体、Python、Clang、age、Blood と XML パッケージ、Lean、cccc も含みます。個人の mise 設定は読み込みません。
- 入るたびにルートと Web の `bun.lock` に従って依存を確認し、`.local/yomu-engine` をビルドします。Chromium は Linux では Nix、macOS では固定した Playwright の CLI から取得します。初回以降はそれぞれのキャッシュを使います。
- [Android](../apps/android/README.md#ビルドとテスト) は `nix develop .#android` で JDK 21 と GitHub CLI を追加します。Apple アプリのビルドには Xcode、サーバーのコンテナ試験には Docker と Compose を別途用意します。署名鍵や接続情報は flake に含めません。

Nix を使わない場合は mise、Git、curl、shasum、Clang、Python 3.11 以上を用意し、`mise trust && mise install && mise run setup` を実行します。ブラウザー試験には Chromium、証明には Lean 4.14.0 も必要です。

## 自分の記事を読む

開発サーバーを起動したまま、追加のターミナルではそれぞれルートで `nix develop` を実行します。

1. `mise run host` を実行します。
2. もう一つのターミナルで `mise run pair` を実行し、[通常画面](http://127.0.0.1:3000/) で端末名とコードを入力します。コードは 5 分間、1 回だけ有効です。
3. 「購読を追加」でサイトやフィードの URL を入力します。RSS がない一覧では記事を 2 件選んでプレビューできます。JavaScript を実行するサイトには [Compose の隔離ブラウザー](../infra/README.md) が必要です。
4. `J` / `K` で記事を移動し、`S` で保存、`M` で既読を切り替えます。`R` で関心を伝え、`?` でショートカット一覧を開けます。購読元を複数のフォルダに入れるときは管理画面に 1 行ずつ入力します。

API は `127.0.0.1:4318` で動き、`.local/yomu.sqlite` と `.local/yomu.sqlite.key` を使います。初期状態で外部配信と AI は無効です。開発時だけ `YOMU_MOCK=1 mise run host` で引用の動作を試せます。端末の登録、MCP、[Linux](../infra/README.md#linux-サーバーで-ai-を動かす) や Mac の AI 接続、定時バックアップと復元は [運用手順](../infra/README.md) にまとめました。

## RSS の要約と翻訳

「設定」→「RSS の要約と翻訳」で AI の接続先を選び、フォルダやフィードにチェックを入れて保存します。初期設定はオフです。自動生成を有効にすると、対象の記事本文を選んだ接続先に送ります。サービスによっては利用料がかかります。

- 対象の新着記事と本文が更新された記事を順に処理します。関心度や「あとで読む」への保存は問いません。未読のまま一覧で要約を確認でき、同期後はオフラインでも対訳や訳文を開けます。
- フォルダ名は完全一致で、複数の所属先のどれかが一致すれば対象です。フィードも選択している場合は一度だけ処理します。停止中、外部送信禁止、非公開の購読元は除きます。
- 「今ある未読記事も対象にする」はその保存時だけ有効です。生成済みの記事を除き、失敗した未読記事も処理します。対象を外すと待機中の処理を取り消します。生成済みの内容は記事とともに残ります。
- 短い抜粋のときは公開ページから本文を補い、取得できなければ届いた範囲を使います。冒頭最大 8,000 文字から要点と質問例を作り、本文は 1 回あたり最大 80 段落・4,000 文字に分けて日本語に訳します。生成に失敗しても原文は読めます。重複課金を避けるため、結果が不明な送信は自動で再試行しません。

## あとで読む

- 知り合いから届いた記事は `L` で URL を入力します。公開 HTML の本文を保存し、サイトの購読は始めません。既に取り込んだ URL はその記事を使います。ログインや JavaScript の実行が必要なページには対応していません。
- 購読中の記事は `S` で同じ一覧に保存します。`G` → `S` で「あとで読む」を開きます。保存が新しい順です。本文末の「読み終えて次へ」か `E` で「読了」に移して次の記事を開きます。`G` → `E` で読了した版の要点と質問例を見返せます。同じ版を `S` で戻すと要約はそのままです。読了せず保存を解除するには一覧にあるうちに `S` を押します。`J` / `K` なら一覧に残したまま移動できます。
- 短い抜粋や末尾が途切れた RSS は手動・自動で保存したときに公開ページの本文を補います。抽出できなければ「抜粋のみ」と表示し、届いた範囲を使います。送信を禁止した購読元、停止中の購読元、非公開の URL は対象外です。
- [固定記事で試す](http://127.0.0.1:6006/iframe.html?id=screens-workspace--later&viewMode=story) には `mise run storybook` を起動します。デモは一覧にある URL と回答例だけを使います。

「設定」から、次の二つを個別に有効にできます。Mac ローカル版の初回は「厳選する」とローカル AI（導入時のみ）を有効にします。ほかの構成では初期状態は両方オフです。以前から保存していた記事には遡りません。

1. **新着から自動で追加**　関心の学習を有効にして「厳選する」（80 点以上）か「幅広く拾う」（55 点以上）を選びます。1 購読元の 1 回の取得で新着上位 3 件まで。ホスト内で配信元や話題の得点を、手動保存・評価した最大 256 件の見出しの単語で補正します。点数は順位の目安です。未評価ならまず読みたい記事を保存し、似た記事を増やす・減らすで教えます。自動追加を学習には使いません。
2. **要点・話題・質問例**　接続先を選ぶと、今後手動または自動で保存した記事の冒頭を最大 80 段落・計 8,000 文字まで送り、1 回で生成します。料金がかかる場合があります。冒頭の「要点と質問」から質問を選ぶと下書きが開きます。質問の送信、翻訳、Wiki への反映は手動です。生成に失敗しても本文を読めます。

## 記事を横断して読む

- `Q` で「ライブラリに質問」を開き、質問を入力します。「送信前に資料を探す」はホスト内の本文検索です。単語が一致する新しい候補最大160件から、原文の該当箇所を1記事につき1段落、最大6件表示します。送信先を選び、不要な引用のチェックを外して「選んだ資料で質問」を押します。根拠が見つからないときは言い換えてください。回答中の出典からその版の段落に戻れます。
- Web と Android では原文の1段落内で範囲を選び `H` を押すかマーカーのボタンを使います。Apple 版では段落の長押しや副クリックからハイライトを追加し、引用したい部分を残します。`N` で記事を横断して引用や注釈を検索し、記事と引用の両方のタグで絞り込めます。引用を開くと元の版に戻ります。
- 別の購読元から7日以内に同じ URL（追跡用パラメータやページ内リンクを除く）または正規化後に同じ14文字以上の見出しが届くと、新着には代表の1件だけ出ます。`G` → `D` と購読元別の一覧では残りの掲載分も開けます。記事ごとの既読、スター、注釈は独立しています。

## 対訳で読み、疑問を Wiki に残す

Web、Apple、Android で `1` は原文、`2` は対訳、`3` は日本語訳です。`T` は選択中または読んでいる段落だけを訳します。訳がない段落には原文が残ります。右上向きの矢印から配信元の記事を開けます。

本文を選択するか読みたい段落までスクロールして `A` を押すと、質問画面で送信する原文を確認できます。送信先と資料を確認して質問し、回答の Wiki ボタンで出典と一緒に取り込みます。編集して変更を承認すると Wiki に反映されます。出典からは元の記事の版と段落へ戻れます。

手動の翻訳には更新済みのホストと [AI 接続先](../infra/README.md) が必要です。自動生成の対象外では、原文表示だけでは送信しません。生成済みの訳文がないときに対訳や翻訳を選ぶと、表示中の接続先に本文を送ります。クラウドでは料金が発生し得ます。1 回に最大 80 段落、合計 4,000 文字までをまとめます。長い記事では「続きを翻訳」を押して進めます。単独で上限を超える段落は分割せずエラーを表示します。同じ接続先・記事版・段落範囲の翻訳はホストのメモリに最大 128 件まで保持し、再利用する際も外部送信の許可を確認します。手動翻訳は質問履歴や同期データには書き込みません。RSS の自動生成で用意した訳文は記事と一緒に同期します。

## リリース

[リリース PR](https://github.com/upamune/yomu/pulls?q=is%3Apr+is%3Aopen+label%3Atagpr) のマージで [tagpr](../.github/workflows/tagpr.yml) がバージョンタグと下書きを作る。[配布ワークフロー](../.github/workflows/release.yml) が署名済み APK、macOS Universal ZIP、iOS IPA、判定エンジン（Linux x86-64 / arm64、macOS arm64）と SHA256SUMS をそろえ、検査後に公開する。

- [Android の更新](../apps/android/README.md#obtainium) には同じ署名鍵を使う。Obtainium が自動で選べるように APK は 1 つ。
- macOS の配布用 ZIP はアドホック署名で未公証。iOS の IPA は未署名で、利用には App Group を含めた再署名が必要。どちらも別途ホストが必要。
- 配布の予行には `gh workflow run release.yml --ref main` を使う。公開はしない。既存の下書きへの添付に失敗した場合は同じワークフローの手動実行で該当するタグを指定する。すでに公開済みの場合は照合だけを行う。

## 中身と検証

- [Blood](../engine/runner) が XML の走査、改版・再巡回・既読競合・関心・発行区間の判定を担当します。[TypeScript ホスト](../services/host) が通信、記事への変換、SQLite と全文検索、認証、同期を担います。
- [定時便と配信](../services/delivery/jobs.ts) は記事版を固定し、経路ごとに送信結果を記録します。[AI と Wiki](../services/ai) は回答の出典を検査し、変更案の承認と取消を扱います。[MCP](../services/mcp) には別の資格情報を発行します。
- [API の型](../packages/contracts/api.ts) と入力検査から [OpenAPI](../packages/contracts/openapi.json) と 3 言語の同期クライアントを生成します。変更後に `mise exec -- bun run generate` を実行します。

| コマンド | 確認する内容 |
| --- | --- |
| `nix flake check` | Node.js と SQLite、Bun、Lean、cccc を起動し、固定した Blood でエンジンをビルド |
| `mise run ci` | ホストの型、統合テスト、判定・配送の回帰、Web の型、テスト、ビルド |
| `mise run quality` | Web の整形、lint、未使用コード、複雑度 |
| `mise run proof` | Lean 4.14.0、Quint、実装との照合、意図的に壊した発行処理の検出 |
| `mise run apple` / `mise run android` | 各 SDK がある環境でのネイティブのテストとビルド |

[検証スキル](../.agents/skills/verify-yomu/SKILL.md) に長時間のテストと検査の限界、[Web の検証記録](../apps/web/README.md) に `break-ui` の再現手順があります。

[他のリーダーとの機能比較](reader-comparison.md) · [実装計画](../PLAN.md) · [設計書](../DESIGN.md) · [仕様](../spec) · [当初の試作](../prototype) · [配送ツール](../delivery/README.md) · [CI](https://github.com/upamune/yomu/actions)

写真は [Unsplash](https://unsplash.com/license) の [Stefano Gabryel](https://unsplash.com/photos/xVCT5-xIWO4)、[Jukka Aalho](https://unsplash.com/photos/OaPksPcVp50)、[Arya Winarto](https://unsplash.com/photos/El-NacnPai4)、[sofia neumann](https://unsplash.com/photos/u_uasbhg8xs)。Lucide のライセンスは prototype/index.html 内に収録。
