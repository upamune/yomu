# yomu

RSS の新着と、あとで読みたい URL をひとつの読書リストに。

`S` で保存。リンクを貼るなら `L`。`G` → `S` でリストを開き、読み終えたら `E` で次の記事へ。

- **選ぶ**　気になる話題を教えると、購読中の新着から読みたい記事を自動で拾います。
- **読む**　原文と日本語訳を段落ごとに並べ、気になった一節を選んで質問できます。
- **残す**　回答を出典と一緒に Wiki へ。引用から元の版の該当段落に戻れます。

## Mac で使う

Apple Silicon、Nix、Xcode と Apple Development 署名、Ollama を用意します。

```sh
git clone https://github.com/upamune/yomu.git
cd yomu
nix develop -c mise run mac:install
```

初回は約 1 GB のモデルを取得し、`~/Applications/yomu.app` を開きます。AI はこの Mac の Ollama が既定です。[ChatGPT・Claude・Gemini の契約も使えます](docs/guide.md#契約中の-ai-を使う)。

## ほかの端末で使う

[Web](apps/web/README.md) · [macOS / iOS](apps/apple/README.md) · [Android / Obtainium](apps/android/README.md#obtainium) · [Releases](https://github.com/upamune/yomu/releases/latest)

複数端末で同期するには[サーバーを用意](infra/README.md)します。上の Mac 版はこの Mac からのみ接続できます。

[使い方と開発環境](docs/guide.md) · [デザインシステム](packages/design/README.md) · [検証記録](docs/acceptance.md)
