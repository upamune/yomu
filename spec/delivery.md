# スターと配信の安全性

[delivery.qnt](delivery.qnt) は、記事 1 件のスター操作と、確定済みイベント 1 件のメール・Webhook 配信を同時に扱う。各経路に宛先を 1 件ずつ置き、宛先番号を両方とも 1 にしてキーの取り違えを検出する。各経路の送信開始は初回を含め最大 2 回とした。

| 保ちたい性質 | モデルで検査したこと | 故意に壊した場合の反例 |
|---|---|---|
| 手動設定を優先する | 手動で付けたスターも外したスターも、自動に戻すまで保持する | `autoWins` で手動オフを再判定が上書き |
| 停止済みの宛先へ送らない | 停止時点から送信開始回数が増えない。送信中の応答だけは受け取れる | `ignoreBlock` で停止後のメールが開始 |
| 経路を独立させる | 内部の配信キーを `(event_id, channel, destination_id)` とし、再試行でも維持する | `sharedKey` で Webhook がメール用キーを使用 |
| 受付不明なら自動再送を止める | 未受付が確実な場合のみ再試行を許す。受付不明になった経路は保留する | `retryUnknown` で受付不明のメールが再送 |

## 検査結果

2026-12-27、Quint 0.35.1、Node.js 24、Java 21 で実行。型検査と固定シナリオ 4 件が通った。最大 32 ステップのランダム実行 10,000 回、TLC の全 1,944 到達状態、Apalache 0.62.4 の 6 ステップ有界検査で違反はなかった。表の変異 4 件はすべて違反として検出した。

宛先停止と送信開始の判定は直列化できると仮定した。確定後のイベント内容は固定する。手動での再送、宛先の再開、配信先での重複排除、最終的な到達は範囲外。これは配信を管理する側の仕様で、単発送信ツールや実際のネットワークを検査した結果ではない。

## 再現

このファイルのあるディレクトリから実行する。ツールと中間ファイルは一時ディレクトリに置く。

```sh
work=$(mktemp -d)
cp delivery.qnt "$work/"
cd "$work" || exit 1
npm install --prefix . --no-audit --no-fund @informalsystems/quint@0.35.1
q=./node_modules/.bin/quint
"$q" typecheck delivery.qnt
"$q" test delivery.qnt --backend typescript
"$q" run delivery.qnt --backend typescript --invariant safe --seed 0x20261227 --max-samples 10000 --max-steps 32 --verbosity 1
HOME="$work" "$q" verify delivery.qnt --backend tlc --invariant safe --verbosity 5
HOME="$work" "$q" verify delivery.qnt --backend apalache --invariant safe --max-steps 6
```

変異の検査では 4 件とも `Invariant violated` と表示され、個々の検査が終了コード 1 を返す。

```sh
for step in autoWins ignoreBlock sharedKey retryUnknown; do
  echo "$step"
  "$q" run delivery.qnt --backend typescript --step "$step" --invariant safe \
    --seed 0x20261227 --max-samples 100 --max-steps 32
done
```
