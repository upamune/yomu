# yomu で作業するとき

- [設計書](DESIGN.md) と [実装計画](PLAN.md) は目標、[受け入れ記録](docs/acceptance.md) は検証済みの範囲を示す。結果を更新するときは端末、実行環境、模擬接続の範囲を明記する。
- コードは公開。購読 URL、実データ、トークン、配送先、署名鍵、バックアップは Git と CI ログに残さない。開発時は固定フィードやメモリ内 SQLite、模擬 AI を使う。
- `VERSION` が 0.x の間は旧版との後方互換性を保証しない。モデルを単純にできるなら破壊的変更を選ぶ。同じ意味のデータは表現を一つに絞り、不正な状態は型と入力境界で防ぐ。[移行手順](.agents/skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md) に沿って、呼び出し元をまとめて更新し、旧 API・互換分岐・旧仕様だけを守るテストを同じ変更で取り除く。
- 記事、読書位置、未送信の操作や鍵は保護する。保存形式を変える場合は、必要なデータ移行を読み書きの通常経路から分離し、移行・復元や再登録の手順を明記する。
- ルートで `nix develop` に入ると依存と Blood が揃う。Android は `nix develop .#android` を使う。既存の mise 環境では `mise run setup` で準備する。`mise run ci` で確認し、API 変更時は `packages/contracts` を更新して `mise exec -- bun run generate` の生成結果を確認する。サーバー、各クライアント、テストを一緒に更新し、現行版どうしで動作を検査する。
- 採点、配送、発行、DB の境界を変更したら [verify-yomu](.agents/skills/verify-yomu/SKILL.md) で仕様と実装を照合する。外部通信を SQLite トランザクションの中に置かない。
- UI 変更時は [break-ui](.agents/skills/break-ui/SKILL.md)、 [fix-layout-shift](.agents/skills/fix-layout-shift/SKILL.md)、[Web の回帰手順](apps/web/README.md) を使う。操作キューと読書位置が画面幅や再起動で失われないことを確認する。指摘された操作は Web、Android、iPhone・iPad、Mac の該当画面を横断して確認し、ブラウザー拡張にも同じ操作があれば対象にする。
- [運用手順](infra/README.md) の復元テストは新しいボリュームに限定する。`verification/proxy.mjs` は使い切りコードを更新するためテスト専用環境で実行する。
- 利用者に届く機能や修正は、対象の検証と CI が通ったら tagpr のリリース PR を使って積極的に公開する。公開後は GitHub Releases の配布物、Obtainium 用 APK の署名と versionCode、ホスト更新の要否を確認する。
