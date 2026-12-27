---
name: verify-yomu
description: Check yomu interest marks, replay, delivery safety and edition windows when changing Blood rules, scheduler leases, SQLite transactions, delivery workers, or specifications.
---

# yomu の判定・発行・配送の検証

同じ定時便を二重に発行せず、設定の停止や応答喪失があった経路へ勝手に送り直さないことを確認する。自動判定で本人の指定を消さないことも検査する。

## 変更前に照合する

最終照合コミットは `874a78a9f48077c6a787610d02b41fb27b23d26d`。作業中の差分も含めて読む。

```sh
git diff 874a78a9f48077c6a787610d02b41fb27b23d26d -- engine/runner services/delivery services/host/{store,library,main,stories,retention,collector}.ts db/migrations delivery spec verification
```

| 実装 | 対応する検査 |
| --- | --- |
| `engine/runner` の `choose` と `rules` の `resolve`、`services/host/library.ts` の `signal` と `rescore` | `spec/Interest.lean` の判定結果を `verification/editions.test.ts` で Blood と照合。採点の入力履歴、減衰、手動指定の維持は別の実装テスト |
| `engine/runner/rules.blood` の `window`、`services/delivery/jobs.ts` の `claim` と `finish` | `spec/Windows.lean` と `spec/editions.qnt`。対象は `lo < seq ≤ hi`。予約時の版、空の区間、カーソル、号、明細、送信待ちを確認 |
| `services/host/store.ts` の `atomic`、`db/migrations/001.sql` の slots・series・issue_items・outbox | `claim` と `finish` は各々独立した `BEGIN IMMEDIATE`。要約作成は取引の外。発行には同じ世代かつ有効な処理期限が必要。発行途中の例外は全体をロールバックする |
| `services/delivery/jobs.ts` の `queue`、`drain`、`retry`、`recover` と `delivery/worker.py` | `spec/delivery.qnt`、実装の障害注入、Python 単体検査。送信開始と結果記録は別々の取引。通信は間にある。結果不明なら保留し、明示した経路だけ再送する |
| `services/host/{store,library,stories}.ts` と `services/delivery/jobs.ts` の一括取得 | `verification/performance.mjs` で固定 500 件の初回・再取得・既読、1,000 件の発行・RSS を実行。`Store.rows` の回数と発行確定の書き込み回数を制限。実測時間は参考値 |

## 実行

リポジトリのルートで実行する。Node と Bun は `mise.toml`、Quint は `bun.lock` に固定している。Lean 4.14.0 の `lean` を PATH に入れる。Apple Silicon では `.local/lean-4.14.0-darwin_aarch64/bin/lean` も自動で使う。Linux での導入手順は `.github/workflows/ci.yml` の host ジョブを参照。

```sh
mise run setup
mise run proof
mise exec -- node_modules/.bin/playwright install chromium --only-shell
TEST_BROWSER=1 mise exec -- bun run check
```

夜間相当は `QUINT_RUNS=10000 PBT_RUNS=500 mise run proof`。初回は必ず `proof` を先に実行する。生成物の `.local/marks.json` と `.local/editions.itf.json` が無いと通常テストでは照合がスキップされる。

- Lean は手動指定・有効状態と 0〜100 点の 808 組を列挙する。区間については定理と 215,985 例を検査する。関心の的中率や本人の評価は対象外。
- Quint は TypeScript バックエンド、seed `0x20261227`、最大 40 遷移、通常はモデルごとに 1,000 回の乱択。発行は 1 系列、2 ワーカー、3 枠、各 2 記事。配送は 1 イベント、メールと Webhook 各 1 宛先。全状態の網羅や外部到達の証明は含まない。
- `verification/check.sh` が出力する発行モデルの ITF トレースを SQLite と Blood に再生する。全乱択列を実装に再生するわけではない。配送モデルは別の実装テストで停止・応答消失・再送を照合する。fast-check の seed は `20261227`、通常 50 回。
- `verification/mutation.sh` は `.local` の一時コピーだけで世代検査と期限検査をそれぞれ無効にする。`detected: generation` と `detected: lease` の両方、続く元のテストの成功を確認する。コンパイル失敗は検出成功に含めない。

## 失敗した場合

期限切れになったワーカー A の仕事を B が取り直し、その後 A が古い結果を返すとき、A の `finish` は false でなければならない。B がまだ取得していない場合も期限切れだけで拒否する。最初に食い違う遷移で世代、期限、カーソル、固定した版、配送 ID を照合する。再現した seed と縮小した入力を回帰テストに残す。仕様の想定が違う場合は実装上の原子的な範囲を確認してからモデルを更新する。失敗を消すために不変条件を弱めない。

実装、仕様、再生、変異検出を再確認できたコミットだけを新しい照合点とする。照合を省いた変更を追う場合は `maintain-formal-verification-skill` も参照できる。
