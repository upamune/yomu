# yomu for Apple

iOS 18 以降と macOS 15 以降を対象にしています。`ReaderKit` が SwiftUI の画面、API、SQLite キャッシュを共有します。Xcode プロジェクトを同梱しています。プロジェクト定義を変更する場合は `project.yml` を編集して XcodeGen 2.49.1 で `xcodegen generate` を実行します。

## 起動

1. リポジトリのルートでホストを起動し、同じデータベースを指定して `node services/host/admin.ts pair` でコードを発行します。
2. Xcode 26 以降で `apps/apple/Yomu.xcodeproj` を開き、iPhone は `Yomu`、Mac は `YomuMac` を実行します。実機には自分の Team で署名します。iOS アプリと `Share` の両方に App Group `group.app.upamune.yomu` を登録してください。識別子を変更する場合は `Shared.entitlements`、`ShareController.swift`、`Library.swift` の値も合わせます。
3. サーバーの HTTPS オリジンと使い切りコードを入力します。開発機と iOS シミュレーターは `http://127.0.0.1:4318` にも接続できます。端末の鍵を Keychain に保存するため、署名を無効にしたビルドはコンパイル確認専用です。
4. 「購読を追加」で候補を検索します。iOS では Safari の共有シートから yomu に渡し、アプリを開くと候補を確認できます。共有拡張は URL を App Group の受信箱に保存します。購読を確定する操作はアプリ内で行います。
5. 「設定と配信」から時刻・曜日・メールと Webhook の対象、定時便の追加、個人用 RSS、配信履歴、関心の半減期、評価、端末の失効を操作できます。外部の宛先と AI の接続情報はサーバーで構成してください。

## 読み方

- Safari の共有シートや `L` で記事の URL を渡し、「あとで読むに追加」で保存します。「購読」タブに切り替えると同じ URL でフィードを探せます。購読中の RSS 記事はしおりか `S` で同じ一覧に追加します。`G` → `S` で一覧を開き、記事末のボタンか `E` で読み終えて次へ進みます。[新着の自動追加と要点の生成](../../docs/guide.md#あとで読む) は「AI の設定」→「自動保存と要約」で選べます。

[「設定と配信」→「AI の設定」→「要約と翻訳の自動生成」](../../docs/guide.md#rss-の要約と翻訳) で、保存前に日本語の要約と訳文を作るフィードやフォルダを選べます。
- 記事下部の翻訳アイコンから、対訳や段落ごとの翻訳を選べます。
- ⌘ K でコマンド、G の後に A / U / S / P / F / W ですべて・未読・あとで読む・ピックアップ・スター・Wiki に移動します。1 / 2 / 3 で原文・対訳・訳文、T で段落訳、A で段落について質問します。
- J / K で前後、S で保存、M で既読切り替え、F でスター、/ で検索、? でキー一覧。Mac では記事のコンテキストメニューから別ウインドウを開けます。
- 段落をタップしてから質問や Wiki を開くと、その部分を引用できます。質問前に送信する本文の範囲を絞れます。過去の会話を選び、引き継ぐ履歴を個別に指定してください。複数の記事は各行のコンテキストメニューで比較対象に追加します。
- Wiki では既存ページへの追記、編集案の承認、取消、出典への移動、リンクの検査、Markdown フォルダの書き出しができます。Mac の「フォルダの編集を取り込む」で書き出したフォルダを選ぶと `wiki/topics` を比較します。画面を開いたままアプリに戻るか「再比較」で再検査します。取り込む変更を選んで差分を承認してください。
- `yomu://article/<ID>?revision=1&paragraph=0` は記事版と段落を開きます。ほかに `yomu://wiki`、`yomu://issues`、`yomu://subscribe?url=<URLエンコード済みのアドレス>` を扱います。

## 同期と保管

- SQLite に同期済みの全記事と設定、未送信操作、競合を保存します。受信カーソルと送信済み操作の消し込みは同一トランザクションで更新します。通信が切れたら同じ操作 ID で再試行します。同期は操作時、画面復帰時、起動中は毎分行います。
- キャッシュにある記事本文はオフラインで読めます。画像は認証付きのメディア API 経由で取得し、メモリに保持します。旧版の読み出し、購読の追加、AI、Wiki の承認にはサーバーへの接続が必要です。
- サインアウトで Keychain と SQLite を消去します。サーバーに届かなかった場合は別端末から失効してください。[Mac ローカル版](../../docs/guide.md#mac-で使う)は Ollama と[契約中の AI](../../docs/guide.md#契約中の-ai-を使う)に接続できます。別のサーバーから Mac の AI を呼ぶときはブリッジを使います。Apple アプリに AI 接続用の API キーを設定する必要はありません。

## 検証

このフォルダでユニットテストとコンパイルを実行します。

```sh
swift test -j 2
xcodebuild -jobs 2 -project Yomu.xcodeproj -scheme YomuMac -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO build
xcodebuild -jobs 2 -project Yomu.xcodeproj -scheme Yomu -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

リポジトリのルートで依存関係と `.local/yomu-engine` を準備後、次のテストで登録、記事保存、出典付き Wiki の承認、再起動後の復元を確認できます。iPhone 17 Pro 以外を使う場合は `YOMU_SIMULATOR` に機種名を指定してください。専用シミュレーターを一時作成して終了時に削除します。テスト用フィードを Collector に渡し、ホストの API とインメモリ SQLite で検査します。メールや外部 AI は呼び出しません。

```sh
node apps/apple/UITests/run.mjs
```

実機での共有、カメラからの QR コード読み取り、VoiceOver、外部 AI の認証、Mac の署名済みアプリでのフォルダ選択は別途確認が必要です。
