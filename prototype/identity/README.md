# yomu のアイコンと紙面

[比較画面と素材をダウンロード](https://github.com/upamune/yomu/raw/refs/heads/design/identity/prototype/identity/yomu-preview.zip)して、展開したフォルダの `yomu.html` を開く。比較には固定の記事と写真を使い、実際の購読や設定には触れない。

![新しいアイコン6案](previews/icons.png)

## 元の栞からどこまで引くか

「栞の比較」で元のCと3つの案を並べる。保存した記事には共通で赤い栞が付く。右上の月と太陽で明暗、画面上部のボタンで表示形式を切り替えられる。

![布張りの栞と新しい3案](previews/shortlist.png)

| 案 | 残したもの | 別の選択肢 |
| --- | --- | --- |
| C1 朱の栞 | 右寄りの赤、表紙の余白、背の細い帯 | 元の布目や縫い目まで表現する |
| C2 薄紙 | 2枚の栞が透ける重なり | 細かな陰影を描き込む |
| C3 折り返し | 斜めのリボンと先端の切り込み | 表紙を残し、縦に吊るす |
| I 朝刊 | 紙面と朝日の間の余白 | 時刻を文字盤で示す |
| J ページ | 重なる2枚のカーブ | めくれる紙の裏まで描く |
| K 行間 | 行末の長さが違う段落 | 実際の文字を入れる |

## 試し読みと素材

「ロゴと紙面」からは同じ本文を見比べられる。「組み合わせ」ではアイコン、ロゴ、配色、書体、レイアウトを別々に選べる。ロゴはパスで描き、本文には端末のフォントを使う。選択した組み合わせはURLに残る。テストデータの変更や再読み込みで記事の状態はリセットされる。

![ロゴと紙面4案](previews/paper.png)

「仕様と素材」では選んだ組み合わせのロゴ、原画、配色や組版のトークンを書き出せる。新案は単色のSVGと、Icon Composer用の `Yomu.icon` とAndroid用の `res` を収めたZIPにも対応。Androidのアプリから使う場合のリソース名は `@mipmap/yomu`。

## 再生成

このブランチのルートで `bun prototype/identity/build.mjs` を実行すると、リポジトリ内のプレビューと[試作用リーダー](../index.html)から `.local/yomu.html` を作る。ZIPの作成には `zip` コマンドを使う。

図形の原本は [art.mjs](art.mjs)。編集後はビルドの前に `node prototype/identity/compose.mjs` を実行し、Icon Composerの書類とWebPを再生成する。Xcode 27.2に同梱されたIcon Composerと `cwebp` で確認した。

- [Appleのアイコン設計](https://developer.apple.com/design/human-interface-guidelines/app-icons)を参考に、形状と色を層ごとに指定。iOSの通常・ダーク・着色の見本はIcon Composerのデザイン世代27で出力した。
- [Androidのアダプティブアイコン](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive)に合わせ、背景、前景、単色レイヤーを分離。画面の円形と単色はブラウザでの表示例。実際の形と色はランチャーや壁紙に依存する。

## 確認範囲

macOSで6案のZIPを展開し、Icon Composerで各1024pxの画像を生成。Android SDKのAAPT2で各案を個別にコンパイルし、API 36のリソースにリンクした。iOS、Androidとも実機のホーム画面では未確認。

Chromiumで幅320、680、1280、2560px、文字サイズ100%と200%、明暗、長い配信元名や見出し、記事0件・1件・1,000件を確認。幅320・390・768・1280pxのタッチ操作も確認した。6配色の明暗で本文、補足、操作、スター、エラーを紙面、一覧、サイドバー、選択背景と照合。全240組の最低コントラスト比は4.59対1。
