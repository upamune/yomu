# yomu に保存

開いている記事をツールバーから「あとで読む」に保存します。[最新リリース](https://github.com/upamune/yomu/releases/latest) からブラウザに合う ZIP をダウンロードしてください。

## Chrome

`yomu-*-chrome.zip` を展開し、使い続ける場所に置きます。`chrome://extensions` で「デベロッパー モード」を有効にして、「パッケージ化されていない拡張機能を読み込む」から展開したフォルダを選びます。更新時は同じフォルダの中身を入れ替えて拡張の管理画面で再読み込みします。

## Firefox

デスクトップ版 Firefox 142 以降で `about:debugging#/runtime/this-firefox` を開き、「一時的なアドオンを読み込む」から `yomu-*-firefox.zip` を選びます。展開は不要です。未署名のため [Firefox の再起動まで](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) 有効です。

## 使い方

設定画面に自分の yomu のトップページ URL を入力し、そのサイトへのアクセスを許可します。開いた Web 版でログインし、未登録ならブラウザを登録します。拡張をツールバーに固定し、記事を開いてアイコンを押すと保存が始まります。ポップアップを閉じても処理は続きます。

| 操作             | 使い方                                                                    |
| ---------------- | ------------------------------------------------------------------------- |
| 今のページを保存 | アイコン、または `Alt Shift Y`（Mac は `⌥ ⇧ Y`）                          |
| リンク先を保存   | リンクを右クリックして「リンクを yomu に保存」。アイコンの ✓ が完了の目印 |
| メモを追記       | 保存後にメモ欄の矢印、または `⌘ Enter` / `Ctrl Enter`。1,000 文字まで     |
| 開く             | 「記事を開く」で保存先へ。左上のロゴで「あとで読む」の一覧へ              |

## 接続とデータ

接続先は HTTPS またはこの PC の localhost / 127.0.0.1 です。拡張の設定に保存するのは接続先だけです。サイトの権限は選んだホストに対して要求し、送信時にはポートを含むオリジンを照合します。記事サイトの本文や Cookie は取得しません。URL のクエリも保存対象なので、公開記事で使ってください。

Web 版のタブがあればそこで、閉じていれば yomu の静的ファイルを一時的に開いたバックグラウンドタブで `POST /v1/later` を実行します。Web 版と同じログイン状態と共有保存の処理を使います。認証切れのときは再ログインしてから保存し直してください。オフライン中の自動再送はありません。

## 開発

リポジトリのルートで `mise run extensions` を実行し、`apps/extension/dist/chrome` または `apps/extension/dist/firefox/manifest.json` を読み込みます。Python 3 の標準ライブラリだけで Web 版の色・余白・ロゴとリポジトリの VERSION を取り込み、配布用 ZIP も作ります。PNG は Web 版の mark.svg を各サイズに書き出したものです。

`mise run setup` と `mise exec -- bunx playwright install chromium firefox` の後に `mise run extensions:check` を実行します。使い捨ての Chromium プロファイル、固定記事、実 API とメモリ内 SQLite を使います。テスト用に権限を付与し、画面をタブで検査した後、`chrome.action.openPopup()` でも保存と表示幅を確認します。Firefox では WebDriver BiDi でテスト用の拡張を読み込み、固定 URL とメモが同一オリジンの模擬 API に届くことを確認します。実際の Cloudflare Access へのログインは行いません。
