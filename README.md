# yomu

[実装計画](PLAN.md) ／ [設計書](DESIGN.md) ／ [配送手順](delivery/README.md)

## 試す

記事の星の横にある調整ボタンで「読みたい」「今は違う」を選ぶ。他の記事の印も変わる。「ピックアップ」で選定結果を確認する。F でスター、R で調整。サイドバーの「メール・Webhook」で経路、時刻、対象を選び、ファイルアイコンで配信用 JSON を出力できる。画面内の配信先と記事は架空。画面から外部送信しない。

試作は評価・印・保存・Wiki のメモ・時刻・配信設定をブラウザー内に保存する。リセットはサイトデータの削除で行う。実際の秘密や機密情報は入力しない。外部 AI の回答、購読の取得はサンプル。再配布用の画面ソースは prototype/ にある。

## 再検査

展開後、ここで実行する。Node.js と Python 3.11 以降を使用する。

~~~sh
node tests/decisions.cjs
(cd delivery && python3 -B -m unittest -v)
python3 delivery/yomu_send.py delivery/example.json --channel email
python3 delivery/yomu_send.py delivery/example.json --channel webhook
~~~

採点・絞り込みの 808 通りと乱択 10,000 ケース、配送ツール 9 テストを実施。試作から出力した定時便 8 記事と単記事 1 件も各経路の入力検査を通過。実送信には別途サーバー側の設定と明示的な実行が必要。記事の実収集、永続キュー、VPS 自動運用は未実装。

形式仕様と検査の再現は [関心判定](spec/interest.md) ／ [配信停止・再送](spec/delivery.md) ／ [定時便の区間](spec/lean.md) ／ [発行処理](spec/quint.md) を参照。検査対象は仕様モデル。予測の的中率や外部での到着は保証しない。

写真は [Unsplash](https://unsplash.com/license) の [Stefano Gabryel](https://unsplash.com/photos/xVCT5-xIWO4)、[Jukka Aalho](https://unsplash.com/photos/OaPksPcVp50)、[Arya Winarto](https://unsplash.com/photos/El-NacnPai4)、[sofia neumann](https://unsplash.com/photos/u_uasbhg8xs)。Lucide のライセンスは prototype/index.html 内に収録。
