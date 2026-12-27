# yomu

自分のサーバーで動く、日本語の個人用フィードリーダーです。通勤中にスマートフォンで保存した記事を Mac で開き、前の版と見比べて、引用した段落ごと Wiki に残せます。

[Web](apps/web/README.md) · [macOS / iOS](apps/apple/README.md) · [Android](apps/android/README.md) · [デザインシステム](packages/design/README.md) · [サーバーの運用](infra/README.md) · [実装状況と未検証項目](docs/acceptance.md)

ソースコードは公開しています。自分のライブラリは VPN 内の HTTPS で運用してください。購読 URL、登録コード、AI の鍵、バックアップは非公開です。現時点での検証範囲は開発機、エミュレーター、シミュレーター、CI です。

Android は [Obtainium で追加](apps/android/README.md#obtainium) できます。アプリの追加画面に `https://github.com/upamune/yomu` を貼り付けると、[GitHub Releases](https://github.com/upamune/yomu/releases/latest) の署名済み APK を追跡します。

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

- [flake.lock](flake.lock) で nixpkgs を固定し、Node.js・Bun の版が [mise.toml](mise.toml) と一致することを検査します。mise 自体、Python、Clang、age、Blood と XML パッケージ、Lean、cccc も含みます。個人の mise 設定は読み込みません。
- 入るたびにルートと Web の `bun.lock` に従って依存を確認し、`.local/yomu-engine` をビルドします。Chromium は Linux では Nix、macOS では固定した Playwright の CLI から取得します。初回以降はそれぞれのキャッシュを使います。
- [Android](apps/android/README.md#ビルドとテスト) は `nix develop .#android` で JDK 21 と GitHub CLI を追加します。Apple アプリのビルドには Xcode、サーバーのコンテナ試験には Docker と Compose を別途用意します。署名鍵や接続情報は flake に含めません。

Nix を使わない場合は mise、Git、curl、shasum、Clang、Python 3.11 以上を用意し、`mise trust && mise install && mise run setup` を実行します。ブラウザー試験には Chromium、証明には Lean 4.14.0 も必要です。

## 自分の記事を読む

開発サーバーを起動したまま、追加のターミナルではそれぞれルートで `nix develop` を実行します。

1. `mise run host` を実行します。
2. もう一つのターミナルで `mise run pair` を実行し、[通常画面](http://127.0.0.1:3000/) で端末名とコードを入力します。コードは 5 分間、1 回だけ有効です。
3. 「購読を追加」でサイトやフィードの URL を入力します。RSS がない一覧では記事を 2 件選んでプレビューできます。JavaScript を実行するサイトには [Compose の隔離ブラウザー](infra/README.md) が必要です。
4. `J` / `K` で記事を移動し、`S` で保存、`M` で既読を切り替えます。`R` で関心を伝え、`?` でショートカット一覧を開けます。購読元を複数のフォルダに入れるときは管理画面に 1 行ずつ入力します。

API は `127.0.0.1:4318` で動き、`.local/yomu.sqlite` と `.local/yomu.sqlite.key` を使います。初期状態で外部配信と AI は無効です。開発時だけ `YOMU_MOCK=1 mise run host` で引用の動作を試せます。端末の登録、MCP、Mac の AI 接続、定時バックアップと復元は [運用手順](infra/README.md) にまとめました。

## 対訳で読み、疑問を Wiki に残す

Web、Apple、Android で `1` は原文、`2` は対訳、`3` は日本語訳です。`T` は選択中または読んでいる段落だけを訳します。訳がない段落には原文が残ります。右上向きの矢印から配信元の記事を開けます。

本文を選択するか読みたい段落までスクロールして `A` を押すと、質問画面で送信する原文を確認できます。送信先と資料を確認して質問し、回答の Wiki ボタンで出典と一緒に取り込みます。編集して変更を承認すると Wiki に反映されます。出典からは元の記事の版と段落へ戻れます。

翻訳には更新済みのホストと [AI 接続先](infra/README.md) が必要です。原文表示だけでは送信しません。対訳や翻訳を選ぶと、表示中の接続先に本文を送ります。クラウドでは料金が発生し得ます。1 回に最大 80 段落、合計 4,000 文字までをまとめます。長い記事では「続きを翻訳」を押して進めます。単独で上限を超える段落は分割せずエラーを表示します。同じ接続先・記事版・段落範囲の翻訳はホストのメモリに最大 128 件まで保持し、再利用する際も外部送信の許可を確認します。翻訳は質問履歴や同期データには書き込みません。

## 中身と検証

- [Blood](engine/runner) が XML の走査、改版・再巡回・既読競合・関心・発行区間の判定を担当します。[TypeScript ホスト](services/host) が通信、記事への変換、SQLite と全文検索、認証、同期を担います。
- [定時便と配信](services/delivery/jobs.ts) は記事版を固定し、経路ごとに送信結果を記録します。[AI と Wiki](services/ai) は回答の出典を検査し、変更案の承認と取消を扱います。[MCP](services/mcp) には別の資格情報を発行します。
- [API の型](packages/contracts/api.ts) と入力検査から [OpenAPI](packages/contracts/openapi.json) と 3 言語の同期クライアントを生成します。変更後に `mise exec -- bun run generate` を実行します。

| コマンド | 確認する内容 |
| --- | --- |
| `nix flake check` | Node.js と SQLite、Bun、Lean、cccc を起動し、固定した Blood でエンジンをビルド |
| `mise run ci` | ホストの型、統合テスト、判定・配送の回帰、Web の型、テスト、ビルド |
| `mise run quality` | Web の整形、lint、未使用コード、複雑度 |
| `mise run proof` | Lean 4.14.0、Quint、実装との照合、意図的に壊した発行処理の検出 |
| `mise run apple` / `mise run android` | 各 SDK がある環境でのネイティブのテストとビルド |

[検証スキル](.agents/skills/verify-yomu/SKILL.md) に長時間のテストと検査の限界、[Web の検証記録](apps/web/README.md) に `break-ui` の再現手順があります。

[実装計画](PLAN.md) · [設計書](DESIGN.md) · [仕様](spec) · [当初の試作](prototype) · [配送ツール](delivery/README.md) · [CI](https://github.com/upamune/yomu/actions)

写真は [Unsplash](https://unsplash.com/license) の [Stefano Gabryel](https://unsplash.com/photos/xVCT5-xIWO4)、[Jukka Aalho](https://unsplash.com/photos/OaPksPcVp50)、[Arya Winarto](https://unsplash.com/photos/El-NacnPai4)、[sofia neumann](https://unsplash.com/photos/u_uasbhg8xs)。Lucide のライセンスは prototype/index.html 内に収録。
