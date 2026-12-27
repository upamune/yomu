# yomu の紹介ページ

ルートで `./website/build.sh` の後、`python3 -m http.server 6961 --bind 127.0.0.1 --directory .local/site` で確認する。GitHub Pages は静的な成果物だけを配信する。試し読みは固定記事と訳文で、ホストや AI への通信はない。写真のクレジットは[ガイド](../docs/guide.md)にある。

[本のモデル](model/book.blend) は Blender 5.2.1 で作成。ルートから `blender --background --factory-startup --python website/model/book.py` を実行すると、[スクリプト](model/book.py) からモデルと透過 WebP を再生成する。手動でモデルを調整した場合は上書きに注意する。
