# ![yomu](docs/yomu.svg)

RSS と「あとで読む」をひとつに。

購読中の記事は `S` で保存。URL は `L` で追加。興味のある話題の新着は、自動で保存できます。

[Chrome・Firefox 拡張](apps/extension/)なら、開いているページをワンクリックで「あとで読む」に追加できます。

`G` → `S` で「あとで読む」を開き、読み終えたら `E` で次の記事へ。

原文と日本語訳を段落ごとに並べて読めます。気になる一節はハイライトして、AI に質問できます。

## Mac で使う

Apple Silicon の Mac に Nix、Xcode、Apple Development の署名証明書、Ollama を用意します。

```sh
git clone https://github.com/upamune/yomu.git
cd yomu
nix develop -c mise run mac:install
```

初回は約 1 GB のモデルを取得し、`~/Applications/yomu.app` が開きます。既定の AI はこの Mac の Ollama です。ChatGPT、Claude、Gemini の契約も使えます。
