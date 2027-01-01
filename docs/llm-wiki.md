# 自分の Wiki に読書データを取り込む

yomu のハイライトや保存記事を、手元のツールから必要なときに取得できます。どのページにどう書くか、いつ取り込むかは自分の Wiki 側で決めます。yomu に書き込み先のパスや鍵を渡す必要はありません。

## 最初の接続

ホストで取り込み先専用の [MCP 資格情報](../infra/README.md#mcp) を発行します。次の例では「開発」フォルダの記事だけを読み取れます。全体が必要なときは最後の引数を省きます。

```sh
docker compose exec -T host node services/host/admin.ts mcp my-notes articles 開発
```

接続先は yomu のオリジンに `/mcp` を付けた URL です。MCP クライアントは Streamable HTTP の Authorization ヘッダーに Bearer トークンを指定します。返された `token` は秘密管理ツールに入れ、失効に必要な `deviceId` も手元に保管してください。端末用のワンタイムコードは使いません。

CLI なら Node.js 24 と [bin/yomu](../bin/yomu) だけで動きます。リポジトリのルートで `nix develop` に入るか、次のように PATH の通った場所に配置します。

```sh
mkdir -p "$HOME/.local/bin"
install -m 755 bin/yomu "$HOME/.local/bin/yomu"
```

秘密管理ツールから `YOMU_MCP_URL` と `YOMU_MCP_TOKEN` を環境に渡します。接続先は HTTPS を使います。自分のマシン内のループバックだけ HTTP も使えます。

```sh
yomu highlights list --since 7d --json
yomu articles list --starred --limit 10
yomu changes
```

エージェントを使う場合、取り込み先のリポジトリに [ingest-yomu](../.agents/skills/ingest-yomu/SKILL.md) をディレクトリごとコピーします。「yomu から新しいハイライトを取り込んで。初回は件数だけ見せて」のように頼めます。自動化するときは取り込み側で定期実行を設定します。

## 取得できるもの

| CLI | MCP | 内容 |
| --- | --- | --- |
| `yomu highlights list` | `list_highlights` | 引用、注釈、タグ、原文の段落、保存時の訳文 |
| `yomu clips list` | `list_clips` | 再生時刻付きのハイライト |
| `yomu articles list --saved` | `list_saved_articles` | あとで読む |
| `yomu articles list --starred` | `list_starred_articles` | スター |
| `yomu articles list --read` | `list_read_articles` | 既読 |
| `yomu articles get ID --revision 2 --markdown` | `get_article` | 記事の指定版。版を省略すると最新版。MCP は JSON |
| `yomu changes --cursor "$cursor"` | `list_changes` | 記事の状態、ハイライトの変更と削除 |
| `yomu conversations list` | `list_conversations` | メッセージ単位の会話。専用のカーソルを使用 |

`articles` で対象範囲の本文とハイライトの注釈を読めます。「あとで読む」の保存メモは含みません。会話も必要な場合だけ、フォルダを指定せず `articles,conversations` で発行してください。エージェントの操作、回答待ちのメッセージ、閲覧できない記事を参照する会話は対象外です。

## 差分の取り込み

初回は `yomu changes` で先頭から読みます。返り値は `items`、`more`、`cursor` です。1 ページは既定 25 件、最大 50 件です。

1. `kind: highlight` は `articleId` と `mark.id` で照合します。`mark.quote` が引用、`original` がその版の原文の段落です。`mark.paragraph` は 0 起点です。クリップも同じ項目なので二重に取り込まないでください。
2. `kind: article` は `articleId` ごとに保存・スター・既読の各フラグとタグを置き換えます。`kind: deleted` は `articleId` と `markId` で対応する引用だけを外します。
3. ページ全体を取り込んでから `cursor` を保存します。`more` が真なら続けて、偽なら次回の実行で `yomu changes --cursor "$cursor"` を呼びます。中断しても同じ ID に再適用できます。

返すのは各項目の最新状態です。複数回の編集は一つにまとまります。通常の一覧には削除や保存解除が現れないので、同期には差分を使ってください。カーソルは取り込み先・トークン・種類ごとに分けます。権限や対象フォルダの変更で 409 が返ったら、先頭から照合し直してください。

`--since` は初回のみ。変更日時で絞り込みます。既存データの初回登録時刻はホストの移行時刻です。会話はメッセージの時刻を使います。

HTTP クライアントは同じ Bearer トークンで `POST /v1/reading` に `{"collection":"changes","limit":25}`、`POST /v1/reading/article` に `{"id":"記事 ID","revision":2}` を送ります。一覧の `collection` は MCP の名前から `list_` を外した値です。`since` は Unix ミリ秒で指定します。[OpenAPI](../packages/contracts/openapi.json) と [型定義](../packages/contracts/api.ts) を参照してください。

## 旧版からの移行

更新前に全端末の未送信操作を同期し、[バックアップ](../infra/README.md) を取ります。ホストは初回起動時に読書データの索引を作ります。Web を再読み込みし、各端末も同じ版に更新してください。

旧 Wiki のある DB では、ページ、編集履歴、提案、引用した記事の版を `retired_documents` に退避します。通常の同期や MCP からは取得できません。必要な場合は復元した DB のコピーに対し、非公開の作業ディレクトリで次のように JSON に取り出せます。

```sh
umask 077
sqlite3 -readonly -json "$DB_COPY" \
  'SELECT kind, id, version, at, json(body) AS body FROM retired_documents ORDER BY kind, id, version' \
  > retired-documents.json
```

`pages` が最後の内容、`edit` が各版、`proposals` が提案、`source` が引用元です。`body` は JSON 文字列です。退避ファイルは Git に追加しないでください。新規インストールでは退避テーブルを作りません。
