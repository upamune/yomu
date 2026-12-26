# yomu で作業するとき

- [設計書](DESIGN.md) と [実装計画](PLAN.md) は目標、[受け入れ記録](docs/acceptance.md) は検証済みの範囲を示す。結果を更新するときは端末、実行環境、模擬接続の範囲を明記する。
- コードは公開。購読 URL、実データ、トークン、配送先、署名鍵、バックアップは Git と CI ログに残さない。開発時は固定フィードやメモリ内 SQLite、模擬 AI を使う。
- `mise run setup` で依存と Blood を準備し、`mise run ci` で確認する。API 変更時は `packages/contracts` を更新し、`mise exec -- bun run generate` の出力と各クライアントの互換性を検査する。
- 採点、配送、発行、DB の境界を変更したら [verify-yomu](.agents/skills/verify-yomu/SKILL.md) で仕様と実装を照合する。外部通信を SQLite トランザクションの中に置かない。
- UI 変更時は [break-ui](.agents/skills/break-ui/SKILL.md) と [Web の回帰手順](apps/web/README.md) を使う。操作キューと読書位置が画面幅や再起動で失われないことを確認する。
- [運用手順](infra/README.md) の復元テストは新しいボリュームに限定する。`verification/proxy.mjs` は使い切りコードを更新するためテスト専用環境で実行する。
