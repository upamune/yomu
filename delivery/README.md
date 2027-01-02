# yomu の配送アダプター

1回の実行で、1件のイベントを自分宛てのメールまたは自分が管理する HTTPS エンドポイントに送る。Python 3.11 以降の標準ライブラリを使用。VPS 向けの配送処理を単体で確認するための参照実装で、RSS の巡回やスケジュールの自動実行は含まない。

## まず通信せずに試す

ZIP を展開したルートで実行する。

```sh
python3 delivery/yomu_send.py delivery/example.json --channel email
python3 delivery/yomu_send.py delivery/example.json --channel webhook
(cd delivery && python3 -B -m unittest -v)
```

`--send` を付けなければ、ファイルの形式を検査して件数を表示するだけ。認証情報やネットワークは不要。試作で出力した JSON を使うときは `delivery/example.json` の部分にそのファイルを指定する。

## 配送を有効にする

配送先は運用者が環境変数で指定する。ブラウザーでの表示設定はこのコマンドに引き継がれない。秘密値はプロセスの環境に秘密管理ツール等から注入し、ソースやコマンド履歴、JSON、ZIP に残さない。Webhook URL 自体にもトークンが含まれ得る。SMTP や HTTP のデバッグログを有効にしない。

| 経路 | 環境変数 | 設定する値 |
|---|---|---|
| メール | `YOMU_SMTP_HOST` | 送信サーバーの完全修飾ドメイン名。暗黙の TLS、465 番のみ |
| メール | `YOMU_SMTP_USER` / `YOMU_SMTP_PASSWORD` | 認証ユーザーと専用パスワード |
| メール | `YOMU_SMTP_FROM` / `YOMU_OWNER_EMAIL` | 許可された送信元と本人の受信アドレス。各1件、表示名なし、通常の ASCII 形式 |
| Webhook | `YOMU_WEBHOOK_URL` | 信頼する受信先の HTTPS URL。443 番のみ |
| Webhook | `YOMU_WEBHOOK_SECRET` | 受信先と共有するランダムな秘密文字列。UTF-8 で32バイト以上。例として乱数32バイトを16進表記にした64文字を使用 |

接続先は公開 DNS 名に限定。名前解決結果をすべて検査し、許容範囲外のアドレスを含む場合は接続しない。最初の検査済みアドレスに接続し、証明書は元のホスト名で検証する。内部宛先やリダイレクトには対応しない。運用時は送信先の許可リストとネットワーク側の送信制限を併用する。

次のコマンドは**実際に外部へ送る**。対象イベントに外部送信が許可された記事だけがあること、元記事の URL に個人用トークンが含まれないこと、受信者が本人であることを確認して、使う経路の1行だけを実行する。

```sh
python3 delivery/yomu_send.py event.json --channel email --send
python3 delivery/yomu_send.py event.json --channel webhook --send
```

メールはプレーンテキストで、記事名・公開元・元記事の URL とスター・注目の印を載せる。Webhook は入力ファイルそのものを POST する。新着でも朝のブリーフィングでも送るのは記事へのリンクだけで、本文、会話、話題の要約は含めない。

## イベントと受信側

[example.json](example.json) が朝のブリーフィングの例。単記事では `type` に `article.selected` を指定する。朝のブリーフィングは `edition.ready` で、1 日 1 号、記事へのリンクだけを含む。入力は UTF-8、512 KiB 以下、1〜100件。イベント ID と記事 ID は先頭が英数字の ASCII 英数字、ピリオド、コロン、下線、ハイフンからなる1〜128文字の文字列。未知のフィールドや重複キーは拒否する。記事の URL は表示用で、アダプターはアクセスしない。

| HTTP ヘッダー | 値 |
|---|---|
| `Content-Type` | `application/json; charset=utf-8` |
| `Idempotency-Key` | イベントの `id` |
| `X-Yomu-Timestamp` | 送信時の Unix 秒の10進文字列 |
| `X-Yomu-Signature` | `v1=` に続けて HMAC-SHA256 の小文字16進表記 |

署名対象はタイムスタンプの ASCII バイト列、半角のピリオド1バイト、JSON の生のバイト列をこの順に連結したもの。JSON の改行や空白も含む。秘密文字列は UTF-8 でそのまま鍵にする。受信側では JSON を再生成する前に署名を検証する。

```python
import hmac

expected = "v1=" + hmac.digest(secret.encode("utf-8"), timestamp.encode("ascii") + b"." + raw_body, "sha256").hex()
if not hmac.compare_digest(expected, received_signature):
    raise ValueError("署名不一致")
```

時刻の許容差は受信側で例えば前後5分に制限する。署名を確認した本文の `id` と `Idempotency-Key` の一致を確かめ、受信先ごとのイベント ID を一意に記録する。同じ ID・同じ本文の再受信には処理を繰り返さず成功を返し、同じ ID で本文が異なる場合は調査対象にする。通常のチャットサービス独自の Webhook には、受信側でペイロード変換が必要な場合がある。

## 結果の読み方

- 終了コード 0 は入力検査の成功、実送信では SMTP の受理または HTTP 2xx を表す。メールの受信箱への到着までは確認しない。
- 2 は引数や入力のエラー。1 は設定や接続の問題、または受理を確認できなかった場合。応答本文や秘密値は出力しない。
- 自動再送も送信履歴の永続化もしない。通信が切れたときは、送信先がすでに受理している可能性がある。先に受信側を確認する。同じイベントの再試行には元のファイルをそのまま使う。メールはイベント ID から同じ Message-ID を生成するが、重複を排除できる保証はない。
- 廃止した定時便の古いイベントファイルや送信履歴は再送に使わない。復元したバックアップに含まれる古い宛先設定や資格情報もそのまま使わず、必要な宛先は設定し直す。

試験は Python 3.13.5 でモックを使い、ネットワーク送信なしで実施。実際の認証、到達性、各サービスによる受理と表示は未確認。

参考資料は [Python の SMTP_SSL](https://docs.python.org/3/library/smtplib.html#smtplib.SMTP_SSL)、[HMAC](https://docs.python.org/3/library/hmac.html)、[OWASP の送信先検証](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)。
