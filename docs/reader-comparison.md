# Inoreader・Readwise Reader と yomu の機能差

2026 年 12 月 27 日に、各社の公式ヘルプと [yomu の実装](https://github.com/upamune/yomu/tree/57ddb69) を照合した。定時便の廃止と朝のブリーフィングへの一本化を反映している。対象は RSS から記事を選び、読み進め、知識として残す流れ。両社の有料機能と端末限定機能を含む。競合の実アカウントでの動作確認や料金比較は行っていない。表にない機能の有無は判定していない。

## 先に改善したい 3 点

| 順位 | 読んでいて困ること | yomu での実装案 | 確認方法 |
| --- | --- | --- | --- |
| 1 | 保存した RSS が冒頭だけで、翻訳も質問も途中までしか使えない | 手動・自動保存の両方で、抜粋の可能性が高い記事だけ公開ページから本文を補う。抽出後に要約し、取得できなければ「抜粋のみ」と表示。古い版への引用は維持する | 新規 URL と既知 URL を同じ本文にできる。取得失敗時も抜粋を読める。同時保存で取得・推論が重複しない |
| 2 | 読み終えて次へ進むと、さっきの要点を見返せない | `E` は読了アーカイブへ移して次の記事を開く。保存解除は別操作にし、アーカイブでは引用元の版・要点・質問例を保持する | 読了後に別端末から要点を開ける。リストに戻しても同じ版の AI 処理を繰り返さない |
| 3 | 何を読んだか覚えているのに、媒体名とタイトルが出てこない | 質問の対象に「ライブラリ全体」を追加。まず既存の全文検索で候補を出し、送信する資料を確認できるようにする。回答から根拠の段落に戻す | 送信禁止・停止中の資料が混ざらない。本文に根拠がないときに引用を作らない |

**現行動作の再現**　メモリ内 SQLite、固定 RSS、模擬 AI を使用。抜粋 1 段落の RSS を取り込み、全文 2 段落を返す取得先を用意して同じ URL を「あとで読む」に追加した。元ページへの取得は 0 回で、生成された要点は抜粋だけだった。既読にして保存を解除すると記事と既読状態は残り、要点と質問例を含む `reading` が消えた。上の 3 点は提案であり、この比較の段階では未実装。

## 両方にある機能

| 機能 | Inoreader | Readwise Reader | yomu の現状 |
| --- | --- | --- | --- |
| RSS の全文取得 | [記事ごとに読み込む](https://www.inoreader.com/features/full-content) | [部分配信を報告し、以降の記事を元 URL から取得](https://docs.readwise.io/reader/docs/faqs/feed) | **一部対応**。初めて保存する公開 URL は本文を抽出する。[既知の URL](../services/host/collector.ts#L136-L143) は既存記事を使う |
| 読了後の保管 | [Read later から Archive へ移す](https://www.inoreader.com/features/read-later) | [Inbox / Later / Archive や Shortlist を使う構成](https://docs.readwise.io/reader/docs/faqs/filtered-views) | **一部対応**。[読了と保存解除](../services/host/library.ts#L420-L431) は連動。別の保管場所がなく、保存解除した記事は条件次第で[整理対象](../services/host/retention.ts)になる |
| 読みかけ・短い記事の絞り込み | [残り時間、進捗、長さ順](https://www.inoreader.com/blog/2026/12/a-new-look-for-read-later.html) | [進捗、所要時間、ハイライト数などを組み合わせる絞り込み](https://docs.readwise.io/reader/guides/filtering/syntax-guide) | **一部対応**。読書位置は復元できる。あとで読む一覧は [Web](../apps/web/src/lib/view.ts)、[Apple](../apps/apple/Sources/ReaderKit/Navigation.swift)、[Android](../apps/android/app/src/main/java/app/yomu/Models.kt) とも保存日時順 |
| 本文のハイライトと注釈 | [複数箇所に線を引き、メモを付ける](https://www.inoreader.com/features/annotations) | [引用ごとに注釈・タグを付ける](https://docs.readwise.io/reader/docs/faqs/highlights-tags-notes) | **一部対応**。[関心の強調は記事単位](../packages/contracts/api.ts)。選択範囲を質問・Wiki に引用できるが、本文の複数箇所にメモを付けて一覧で見返す機能はない |
| ニュースレターの取り込み | [専用メールアドレスで受信](https://www.inoreader.com/features/newsletters) | [Feed 用、Library 用に受信先を分ける](https://docs.readwise.io/reader/docs/faqs/email-newsletters) | **未対応**。[メール配信](../services/delivery/jobs.ts)は送信のみ |
| 読み上げ | [記事と番組を連続再生](https://www.inoreader.com/blog/2026/01/consume-content-your-way.html) | [途中から再生し、読んでいる箇所を強調](https://docs.readwise.io/reader/docs/faqs/text-to-speech) | **未対応**。[Web](../apps/web/src/components/story.tsx)、[Apple](../apps/apple/Sources/ReaderKit/ArticleView.swift)、[Android](../apps/android/app/src/main/java/app/yomu/Library.kt) に読み上げ操作がない |
| ポッドキャストの文字起こし | [音声を再生し、文字起こしから該当時刻に移動](https://www.inoreader.com/features/podcasts) | [対応するエピソードをテキスト化](https://docs.readwise.io/reader/docs/faqs/adding-new-content) | **未対応**。[添付ファイルの情報](../services/host/parse.ts#L192-L217)は保持する。音声を本文にする機能はない |

## Inoreader で参考になる収集・自動化

| 公式機能 | yomu の現状 |
| --- | --- |
| [条件に応じた自動処理](https://www.inoreader.com/features/rules) | **一部対応**。[関心度による自動保存](../services/host/later.ts)は取得ごとに上位 3 件まで。配信元・著者・本文語句などの AND / OR と、タグ付け・翻訳・通知を組み合わせるルールはない |
| [複数媒体の重複を除外](https://www.inoreader.com/features/filters) | **一部対応**。[関連する記事の表示](../services/host/stories.ts)はまとまる。自動保存と AI 要約では同一内容の別記事を 1 件にまとめない |
| [定期的な AI レポート](https://www.inoreader.com/features/intelligence) | **一部対応**。[朝のブリーフィング](../services/ai/briefing.ts)は最近の未読記事を 1 日 1 回、最大 5 個の話題（重要ニュース・関心・続報・新しい発見）にまとめる。フォルダごとに比較・傾向分析の指示を保存して定期実行できない |
| [未購読の媒体を含めたキーワード監視](https://www.inoreader.com/features/monitoring-feeds) | **未対応**。[保存検索](../services/host/store.ts)の対象は取り込んだ記事。外部の公開フィードを横断する索引はない |
| [ページの一部分を監視](https://www.inoreader.com/features/web-feeds) | **一部対応**。[一覧からのリンク抽出と改版記録](../services/host/collector.ts)は可能。価格表など指定箇所の変化を新しい項目として取り込めない |
| [条件付きのプッシュ通知](https://www.inoreader.com/features/push-notifications) | **未対応**。[即時便](../services/delivery/jobs.ts)はメールと Webhook に対応。ブラウザーや端末に記事を直接通知する手段はない |

## Readwise Reader で参考になる読書・知識整理

| 公式機能 | yomu の現状 |
| --- | --- |
| [ライブラリ全体への質問](https://docs.readwise.io/reader/guides/ghostreader/global)（Web・デスクトップ） | **一部対応**。[質問](../services/ai/chat.ts)は指定した記事、選択箇所、Wiki、朝のブリーフィングなどを使う。[MCP の検索](../services/mcp/server.ts)はあるが、内蔵チャットが質問に応じて全資料から根拠を探す機能はない |
| [自動タグ・プロンプトの編集](https://docs.readwise.io/reader/docs/faqs/ghostreader) | **一部対応**。[保存時の要点・話題・質問例](../services/ai/brief.ts)の指示は固定。生成した話題は記事のタグに反映されない |
| [ブラウザーで表示している本文を保存](https://docs.readwise.io/reader/docs/faqs/adding-new-content) | **一部対応**。[Apple の共有拡張](../apps/apple/Share/ShareController.swift)と [Android の共有](../apps/android/app/src/main/java/app/yomu/MainActivity.kt) は URL を渡す。端末で表示した本文をそのまま保存できない |
| [モバイルのカード式仕分け](https://docs.readwise.io/reader/docs/faqs/feed)と[スワイプの設定](https://docs.readwise.io/reader/docs/faqs/navigation) | **未対応**。[Apple](../apps/apple/Sources/ReaderKit/Shelf.swift) と [Android](../apps/android/app/src/main/java/app/yomu/Library.kt) は一覧が中心。カードを送る操作で確認済みにするモードがない |
| [PDF・EPUB・Markdown の読書資料化](https://docs.readwise.io/reader/docs/faqs/adding-new-content)と[記事 URL の CSV 移行](https://docs.readwise.io/reader/docs/faqs/importing-content) | **未対応**。[購読の OPML 移行と URL 追加](../services/host/collector.ts) はある。Wiki の Markdown 書き出しは別用途 |
| [YouTube の字幕と再生位置の同期](https://docs.readwise.io/reader/docs/faqs/videos) | **未対応**。[記事本文](../packages/contracts/api.ts)から動画の該当時刻に移れる字幕データを扱っていない |

[Readwise Highlights を経由する外部サービスへの同期](https://docs.readwise.io/reader/docs/faqs/exporting)は、Reader 単体の機能として数えていない。
