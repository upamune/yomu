# yomu　薄紙とロゴ

[比較画面と素材をダウンロード](https://github.com/upamune/yomu/raw/refs/heads/design/identity/prototype/identity/yomu-preview.zip)して、展開した `yomu.html` を開く。試し読みには固定記事と写真を使う。登録やネットワーク接続は不要。実際の購読や設定には触れない。

![C2 とロゴ3案](previews/wordmarks.png)

C2「薄紙」に合わせ、同じアイコンと色でロゴだけを切り替えられる。左右キーで前後の案に移る。小さな画面では「試し読み」のメニューからサイドバーを開く。

| 案 | URL | 意図 |
| --- | --- | --- |
| 01 切り込み | `?sheet=logos&logo=A` | アプリに採用。小文字の y の端に栞の切り込みを一度だけ入れる |
| 02 斜体 | `?sheet=logos&logo=B` | 細いセリフと傾きで雑誌の題字に近づける |
| 03 丸い線 | `?sheet=logos&logo=C` | 単線の丸い文字でアイコンの直線と対比させる |

`?sheet=system` で[共通トークン](../../packages/design/tokens.json)を確認できる。色を押すとコピーでき、見出しと栞を押すと既読・保存の見え方を試せる。`?sheet=live&theme=dark` で試作用リーダーを暗い配色で開く。実装した部品とその使い方は[デザインシステム](../../packages/design/README.md)に記載した。

## 素材と再生成

- `yomu-A-light.svg` などはアイコンとロゴの組み合わせ。`yomu-word-A-light.svg` などは文字のみ。`light` は白地用、`dark` は暗い背景用。
- `yomu-C2.zip` には Apple のレイヤーと Android のアダプティブアイコン、単色版が入っている。
- このブランチのルートで `node prototype/identity/build.mjs` を実行すると `.local/yomu.html` を生成する。採用した図形と配色を変更するときは先に `bun run design` を実行する。
- 過去の検討は[アイコン6案](https://github.com/upamune/yomu/tree/10c349a/prototype/identity)と[初期案](https://github.com/upamune/yomu/tree/28bffc3/prototype/identity)を参照。
