# yomu で作業するとき

- [設計書](DESIGN.md) と [実装計画](PLAN.md) は目標、[受け入れ記録](docs/acceptance.md) は検証済みの範囲を示す。結果を更新するときは端末、実行環境、模擬接続の範囲を明記する。
- コードは公開。購読 URL、実データ、トークン、配送先、署名鍵、バックアップは Git と CI ログに残さない。開発時は固定フィードやメモリ内 SQLite、模擬 AI を使う。
- 現在の利用者は本人だけ。旧版との後方互換性は不要。設計が単純になる破壊的変更を許容し、[呼び出し元をまとめて移行する手順](.agents/skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md) に沿って、旧 API・互換用の分岐・不要なテストを同じ変更で取り除く。本人の記事、読書位置、未送信の操作や鍵は保護し、データ移行や再登録が必要なら手順を明記する。
- ルートで `nix develop` に入ると依存と Blood が揃う。Android は `nix develop .#android` を使う。既存の mise 環境では `mise run setup` で準備する。`mise run ci` で確認し、API 変更時は `packages/contracts` を更新して `mise exec -- bun run generate` の生成結果を確認する。サーバー、各クライアント、テストを一緒に更新し、現行版どうしで動作を検査する。
- 採点、配送、発行、DB の境界を変更したら [verify-yomu](.agents/skills/verify-yomu/SKILL.md) で仕様と実装を照合する。外部通信を SQLite トランザクションの中に置かない。
- UI 変更時は [break-ui](.agents/skills/break-ui/SKILL.md)、 [fix-layout-shift](.agents/skills/fix-layout-shift/SKILL.md)、[Web の回帰手順](apps/web/README.md) を使う。操作キューと読書位置が画面幅や再起動で失われないことを確認する。
- [運用手順](infra/README.md) の復元テストは新しいボリュームに限定する。`verification/proxy.mjs` は使い切りコードを更新するためテスト専用環境で実行する。
