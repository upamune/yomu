# 再試行しても同じ号を二度作らない

[editions.qnt](editions.qnt) は 1 シリーズ、3 発行枠、各 2 記事、配信先 1 件、ワーカー 2 台を扱う。枠番号は `(series_id, scheduled_at_utc)` を時刻順に並べたもの。記事には受信順に 1〜6 の番号を振った。

ワーカーが処理権を失っても、古い処理は戻ってくる。確定時に処理権、開始時のカーソル、同じ枠の未発行を再確認する。条件がそろった場合だけ、号・掲載記事・配信待ち行・カーソルを一括で書く。成功応答が消えた場合も同じ要求を再試行できる。

## 検査結果

2026-12-27 に Quint 0.35.1、Node.js 24、Java 21 で実行した。

| 検査 | 結果 |
|---|---|
| 型検査と固定シナリオ | 型検査に合格。成功応答の消失、処理権が切れたワーカーの復帰の 2 件とも合格 |
| ランダム実行 | 各最大 40 ステップで 10,000 回試行し、違反 0 件。別途、3 号すべてが確定する経路も確認 |
| TLC | 到達可能な 73 状態を探索し、違反 0 件。探索の深さは 9 |
| Apalache 0.62.4 | 8 ステップまでの有界検査で違反 0 件 |
| 変異モデル | 確定時の再確認を外すと、4 手で同じ号を 2 回記録。別の経路では 7 手でカーソルが 4 から 2 に逆行 |

`safe` は号が先頭から欠番・重複なく並び、記事と配信待ち行が対応し、カーソルが戻らないことを検査する。モデルはトランザクションの原子性を仮定する。実装ではワーカーごとに進行中の要求を 1 件に制限した仮定を、試行ごとに更新するリーストークンと DB の一意制約で補う。実際の SQL、配信先での重複、障害後の最終到達性は別途検証する。

## 再現

このファイルがあるディレクトリで実行する。検査ツールと中間ファイルは一時ディレクトリに置く。

```sh
work=$(mktemp -d)
cp editions.qnt "$work/"
cd "$work" || exit 1
npm install --prefix . --no-audit --no-fund @informalsystems/quint@0.35.1
q=./node_modules/.bin/quint
"$q" typecheck editions.qnt
"$q" test editions.qnt --backend typescript
"$q" run editions.qnt --backend typescript --invariant safe --seed 0x20261227 --max-samples 10000 --max-steps 40 --verbosity 1
"$q" run editions.qnt --backend typescript --invariant safe --seed 0x20261227 --max-samples 100 --max-steps 40 --observation done
HOME="$work" "$q" verify editions.qnt --backend tlc --invariant safe --verbosity 5
HOME="$work" "$q" verify editions.qnt --backend apalache --invariant safe --max-steps 8
```

以下の 2 件は変異モデルの検査で、いずれも違反を報告して終了コード 1 になる。

```sh
"$q" run editions.qnt --backend typescript --step uncheckedStep --invariant safe --seed 0x20261227 --max-samples 10000 --max-steps 40
"$q" run editions.qnt --backend typescript --step uncheckedStep --invariant monotone --seed 0x20261227 --max-samples 10000 --max-steps 40
```
