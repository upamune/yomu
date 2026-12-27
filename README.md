# yomu

自分のサーバーで動く、日本語の個人用フィードリーダーです。通勤中にスマートフォンで保存した記事を Mac で開き、前の版と見比べて、引用した段落ごと Wiki に残せます。

[Web](apps/web/README.md) · [macOS / iOS](apps/apple/README.md) · [Android](apps/android/README.md) · [デザインシステム](packages/design/README.md) · [サーバーの運用](infra/README.md) · [実装状況と未検証項目](docs/acceptance.md)

ソースコードは公開しています。自分のライブラリは VPN 内の HTTPS で運用してください。購読 URL、登録コード、AI の鍵、バックアップは非公開です。現時点での検証範囲は開発機、エミュレーター、シミュレーター、CI です。

Android は [Obtainium で追加](apps/android/README.md#obtainium) できます。アプリの追加画面に `https://github.com/upamune/yomu` を貼り付けると、[GitHub Releases](https://github.com/upamune/yomu/releases/latest) の署名済み APK を追跡します。

## まず画面を見る

Apple Silicon の macOS、または Linux の x86-64 / arm64 で、mise、Git、curl、shasum、Clang、Python 3.11 以上を用意します。Mac では Xcode のコマンドラインツールを使えます。

```sh
git clone https://github.com/upamune/yomu.git
cd yomu
mise trust
mise install
mise run setup
mise run dev
```

[サンプル記事を開く](http://127.0.0.1:3000/?data=demo) と、データを送信せずにレイアウトを試せます。下端の切り替えで、長い見出し、空、1 件、1,000 件も確認できます。デモと実データは別です。本番ビルドからはデモを外しています。

## 自分の記事を読む

1. 開発サーバーを起動したまま、別のターミナルでリポジトリのルートから `mise run host` を実行します。
2. もう一つのターミナルで `mise run pair` を実行し、[通常画面](http://127.0.0.1:3000/) で端末名とコードを入力します。コードは 5 分間、1 回だけ有効です。
3. 「購読を追加」でサイトやフィードの URL を入力します。RSS がない一覧では記事を 2 件選んでプレビューできます。JavaScript を実行するサイトには [Compose の隔離ブラウザー](infra/README.md) が必要です。
4. `J` / `K` で記事を移動し、`S` で保存、`M` で既読を切り替えます。`R` で関心を伝え、`?` でショートカット一覧を開けます。購読元を複数のフォルダに入れるときは管理画面に 1 行ずつ入力します。

API は `127.0.0.1:4318` で動き、`.local/yomu.sqlite` と `.local/yomu.sqlite.key` を使います。初期状態で外部配信と AI は無効です。開発時だけ `YOMU_MOCK=1 mise run host` で引用の動作を試せます。端末の登録、MCP、Mac の AI 接続、定時バックアップと復元は [運用手順](infra/README.md) にまとめました。

## 中身と検証

- [Blood](engine/runner) が XML の走査、改版・再巡回・既読競合・関心・発行区間の判定を担当します。[TypeScript ホスト](services/host) が通信、記事への変換、SQLite と全文検索、認証、同期を担います。
- [定時便と配信](services/delivery/jobs.ts) は記事版を固定し、経路ごとに送信結果を記録します。[AI と Wiki](services/ai) は回答の出典を検査し、変更案の承認と取消を扱います。[MCP](services/mcp) には別の資格情報を発行します。
- [API の型](packages/contracts/api.ts) と入力検査から [OpenAPI](packages/contracts/openapi.json) と 3 言語の同期クライアントを生成します。変更後に `mise exec -- bun run generate` を実行します。

| コマンド | 確認する内容 |
| --- | --- |
| `mise run ci` | ホストの型、統合テスト、判定・配送の回帰、Web の型、テスト、ビルド |
| `mise run quality` | Web の整形、lint、未使用コード、複雑度 |
| `mise run proof` | Lean 4.14.0、Quint、実装との照合、意図的に壊した発行処理の検出 |
| `mise run apple` / `mise run android` | 各 SDK がある環境でのネイティブのテストとビルド |

[検証スキル](.agents/skills/verify-yomu/SKILL.md) に長時間のテストと検査の限界、[Web の検証記録](apps/web/README.md) に `break-ui` の再現手順があります。

[実装計画](PLAN.md) · [設計書](DESIGN.md) · [仕様](spec) · [当初の試作](prototype) · [配送ツール](delivery/README.md) · [CI](https://github.com/upamune/yomu/actions)

写真は [Unsplash](https://unsplash.com/license) の [Stefano Gabryel](https://unsplash.com/photos/xVCT5-xIWO4)、[Jukka Aalho](https://unsplash.com/photos/OaPksPcVp50)、[Arya Winarto](https://unsplash.com/photos/El-NacnPai4)、[sofia neumann](https://unsplash.com/photos/u_uasbhg8xs)。Lucide のライセンスは prototype/index.html 内に収録。
