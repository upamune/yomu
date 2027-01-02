# 1 台で運用する

Mac だけで使う場合は [Mac ローカル版](../docs/guide.md#mac-で使う) の手順を使います。以下は VPN と Compose を使う場合の手順です。

このリポジトリは公開です。VPN 内の本人用サーバーに Docker と Compose を用意し、作業はリポジトリ直下で行います。以下の手順は新しいインストール用です。既存の `.env` やボリュームは使い回す前に確認してください。

## 初回の起動と登録

```sh
umask 077
test -e .env || cp .env.example .env
openssl rand -hex 32
```

生成した 64 桁を `.env` の `YOMU_KEY` に設定し、別の安全な場所にも保管します。運用開始後に値を入れ替えると、暗号化した購読情報を読めなくなります。`YOMU_ORIGIN` は本人の VPN 内から開く HTTPS オリジンです。末尾にスラッシュやパスを付けません。`YOMU_RELEASE` にはイメージを区別するタグを設定します。`git rev-parse --short HEAD` の値が使えます。外部接続は空欄のまま始められます。

```sh
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8787/health
docker compose exec -T host node services/host/admin.ts pair
```

ポートを変更した場合は `YOMU_PORT` に合わせます。既定で Caddy はループバックの 8787 番だけにバインドし、Web と API を一つのオリジンで返します。データは `data` ボリュームに置きます。Chromium と Blood は外部ネットワークを持たないコンテナです。公開サイトへの HTTP 通信はホストを経由します。

Tailscale Serve を使う例では、本人の機器にだけアクセスを許可した tailnet にサーバーを参加させ、サーバーで `tailscale serve --bg http://127.0.0.1:8787` を実行します。表示された HTTPS オリジンと `YOMU_ORIGIN` を一致させます。変更後は `docker compose up -d --wait` で反映します。公開インターネット向けの転送は不要です。

Web でコードを入力してペアリングします。コードを発行するたびに直前のコードは使えなくなります。有効期間は 5 分、利用は 1 回です。登録後は設定で端末の追加と失効ができます。サーバーからは次のコマンドを個別に使えます。

| 操作 | `docker compose exec -T host node services/host/admin.ts` に続ける引数 |
| --- | --- |
| 新しいワンタイムコード | `pair` |
| 特定の端末やトークンの失効 | `revoke DEVICE_ID` |
| 全端末、MCP、ブリッジ、個人用 RSS を失効させ、新規ワンタイムコードを発行 | `reset` |
| 巡回の遅延、保留数、容量、予算の状況 | `monitor` |

認証が切れても紛失端末に保存済みの本文は遠隔消去されません。ネイティブ端末には画面ロックを設定してください。端末登録や RSS の秘密 URL をログに残さず、`.env`、データボリューム、Mac の認証ファイルは各々の管理者だけが読めるようにします。SQLite 全体を暗号化していないため、ディスク自体の保護も必要です。

## 配信

本人が管理する宛先を `.env` に設定し、`docker compose up -d --wait` で反映します。対象を確認してからアプリで該当する経路を有効にします。

- SMTP は `YOMU_SMTP_HOST`、`YOMU_SMTP_USER`、`YOMU_SMTP_PASSWORD`、`YOMU_SMTP_FROM` と本人専用の `YOMU_OWNER_EMAIL` を設定します。TLS の 465 番を使います。
- Webhook は `YOMU_WEBHOOK_URL` に HTTPS の受け口、`YOMU_WEBHOOK_SECRET` に 32 バイト以上のランダムな共有鍵を設定します。[署名の検査方法](../delivery/README.md) を参照してください。受信側でも `Idempotency-Key` を記録します。
- 宛先はホストで指定します。経路ごとに即時（新着ごと）か朝のブリーフィングかを選び、対象を絞れます。応答喪失は保留になります。相手の受信記録を確認してから必要なイベントだけを再送します。停止時点ですでに送信中だった分は到達することがあります。
- 朝のブリーフィングは 1 日 1 回、既定では毎日 07:30 に発行します。設定できる時刻は 1 つだけで、空にすると停止します。曜日とタイムゾーンは任意です。条件別の定時便や複数の系列は廃止し、発行は `main` の 1 系列だけで行います。
- メールと Webhook が送るのは記事へのリンク（記事名・公開元・URL・印）だけです。話題の要約や本文は送りません。個人用 RSS は今日の号の記事リンクを 1 号 1 項目で返します。

## MCP

```sh
docker compose exec -T host node services/host/admin.ts mcp my-reader articles 開発
```

返った `deviceId` は失効用、`token` は MCP クライアント用です。この例は「開発」に属する購読元だけを読み取れます。最後のフォルダ引数を省くと全フォルダが対象です。権限は `articles`、`conversations`、`write`、`propose`、`subscribe` をカンマで列挙します。[ハイライトの差分取得](../docs/llm-wiki.md) には `articles` のみを指定します。フォルダ限定の資格情報では会話履歴や購読追加、スケジュール変更を許可しません。提案の承認は登録端末で行います。

Streamable HTTP は `YOMU_ORIGIN` に `/mcp` を付け、`Authorization: Bearer` にトークンを渡します。stdio では依存を導入した手元のリポジトリで `node services/mcp/stdio.ts` を起動します。クライアントの秘密設定から `YOMU_MCP_URL` に同じ HTTPS エンドポイント、`YOMU_MCP_TOKEN` にトークンを渡します。資格情報をリポジトリの設定ファイルに書き込みません。

## AI の接続先

必要な接続先だけを有効にします。質問と選択した資料が送信されます。購読元で外部送信を禁止した記事や秘密 URL の購読は資料から除外してください。失敗しても別の接続先へ自動転送しません。

- Ollama Cloud は下記のログイン済み CLI を使えます。API キーで直接接続する場合は `OLLAMA_API_KEY` と `OLLAMA_MODEL`、Fireworks は `FIREWORKS_API_KEY` と `FIREWORKS_MODEL` を設定します。API キー方式では用途ごとのモデルを各プレフィックスの `_CHAT_MODEL`、`_EDITION_MODEL` で上書きできます。
- 従量制接続には `AI_MONTHLY_YEN` と `AI_JOB_MAX_YEN` に正の整数を指定します。月ごとに呼び出し前に 1 件分を固定予約する仕組みです。請求額を実測する機能はありません。契約側の上限も設定し、モデルと入出力の上限から余裕のある単価を指定してください。
- 朝のブリーフィングは `YOMU_EDITION_PROVIDER` で接続先を指定します。値は `ollama-cloud`、`fireworks`、`vamp`、`chatgpt`、`claude`、`gemini`、`ollama` です。要約が間に合わないときや接続先が使えないときは、選んだ未読記事の抜粋で話題を作って発行します。

### リモートの vamp に接続する

Yomu ホストから [vamp の推論用 HTTPS エンドポイント](https://github.com/upamune/vamp/blob/main/deploy/README.md) に直接接続します。各端末にキーを配る必要はありません。`vamp connect` の端末トークンでは推論できないため、ホストには [Yomu 専用の推論キー](https://github.com/upamune/vamp/blob/main/docs/guide.md#service-api-keys) を 1 本用意します。ブリッジや vamp CLI は Yomu 側では不要です。

1. vamp 側で使う接続先とモデルを決め、その範囲に絞ったキーを発行します。例は `vamp key create --id yomu --connection lab --model lab/org/fast --days 30` です。制限付きキーには、Chat Completions の JSON 応答に対応したモデルの正式な ID を指定します。エイリアスに対応したキーを使う場合は、切り替え先のすべてに記事を送信してよいことを確認してください。
2. キーだけをリポジトリ外のファイルに保存し、ホストコンテナの UID 1000 で読めるようにします。次の例では Compose の `compose.override.yaml` に読み取り専用のマウントを追加します。

```yaml
services:
  host:
    volumes:
      - /etc/yomu/vamp.key:/run/secrets/vamp:ro
```

3. Yomu ホストの `.env` で推論用 URL、モデル ID、コンテナ内のファイルパスと予算を設定します。金額は例です。環境変数でキーを渡す場合は `VAMP_API_KEY_FILE` を空にし、`VAMP_API_KEY` に設定します。

```dotenv
VAMP_BASE_URL=https://inference.example.com/v1
VAMP_MODEL=lab/org/fast
VAMP_API_KEY_FILE=/run/secrets/vamp
AI_MONTHLY_YEN=500
AI_JOB_MAX_YEN=5
```

4. 処理中の AI ジョブが終わったら `docker compose up -d --build --wait` で更新します。端末で同期し、「設定」→「AI の設定」→「デフォルト」→「新しいプロファイル」で「vamp」とモデルを選びます。設定後に公開してよい短い質問で応答を確認してください。キーを更新したときは `docker compose up -d --force-recreate --wait host` でファイルをマウントし直します。

モデル候補には `VAMP_MODEL`、`VAMP_CHAT_MODEL`、`VAMP_TRANSLATE_MODEL`、`VAMP_BRIEF_MODEL`、`VAMP_EDITION_MODEL` と保存済みのモデルが表示されます。プロファイルの指定が優先されます。候補に出ることは接続や利用権限の確認を意味しません。Yomu は失敗時に別のプロバイダーへ自動転送しません。vamp 内部の経路と利用上限は vamp 側で管理してください。

### 翻訳用モデル

- Ollama Cloud のログイン済みホストで `ollama pull deepseek-v4.1-flash:1214-cloud` を実行し、モデル一覧が更新されたら翻訳プロファイルでこのタグを選びます。API キー方式の ID は `deepseek-v4.1-flash:1214` です。思考レベルの `none` は `think: false` を送ります。廃止された Flash と版指定のない Flash は選べません。既存の古いプロファイルは編集して12月版に変更してください。
- PLaMo 翻訳はホストの `.env` に `PLAMO_API_KEY` を設定し、ホストを再作成します。「記事の翻訳」「RSS の翻訳」で `plamo-3.0-translate-trial` を選べます。[無料期間](https://docs.plamo.preferredai.jp/ja/pricing) は2027年1月31日までです。試用版は予算を消費せず、日本時間で2月1日になると送信を停止します。有料版への自動切り替えはありません。従量制の `plamo-3.0-translate` を利用する場合だけ、予算を設定し、有料版を明示的に選んでください。
- 試用版で記事・RSS のバックグラウンド翻訳が [利用上限](https://docs.plamo.preferredai.jp/ja/limit) に達したときは、HTTP 429 の `Retry-After` で指定された秒数を待ち、その段落だけ最大2回再試行します。待機がジョブの期限を超える場合や送信結果が不明な場合は自動再送しません。
- 更新前に処理中の AI タスクが終わったことを確認し、ホストをバックアップします。起動時に手動翻訳の保存領域に思考レベルを追加します。暗号化済みの結果、読書位置、注釈、登録端末を保持します。旧版へ戻すときは更新前のバックアップを新しいボリュームに復元します。

### 用途ごとのモデル

[AI の設定](../docs/guide.md#用途ごとに-ai-を選ぶ) で共通のデフォルトプロファイルと用途別の例外を選びます。CLI の場所、認証情報、API の送信先はサーバーかワーカーで管理します。従量課金の接続先では予算設定を確認してください。

- [Codex](https://developers.openai.com/codex/models/)、[Claude Code](https://code.claude.com/docs/en/model-config)、[Antigravity](https://antigravity.google/docs/cli/reference/) はホストが用意したモデル候補と保存済みモデルを表示します。利用権限は各 CLI で確認してください。Fireworks には設定したモデル ID と保存済みモデルを表示します。
- Ollama は接続先の `/api/tags` を約 2 分間隔で確認し、ローカルと Cloud を分けて表示します。Linux でブリッジを使う場合はホストとワーカーをともに更新してください。ワーカーはモデル名だけを自分の担当する接続先に報告します。候補の取得でモデルのダウンロードや推論は行いません。

ブリッジを使う場合はホストと同じ版に更新し、処理中のジョブがない時に利用中の `yomu-ai@…` サービスを再起動してください。Ollama Cloud での文章生成には CLI で登録済みのテキスト専用タグを毎回確認し、アプリからモデルのダウンロードはしません。

「記事の選別」では [Clef 2](https://ollama.com/library/clef-2:cloud) または Clef を使います。ログイン済みの Ollama 0.40.6 以降をブリッジと同じホストで起動してください。ローカルの `/v1/systemone` にクラウド用のタグを渡すので、モデルのダウンロードは不要です。API キー方式では ollama.com に直接送ります。有料プランまたは利用クレジットが必要です。標準の選別は外部に送信しません。

### チャットで Web を調べる

チャットの「Web」は初めからオンです。AI が必要なときに検索や URL の読み取りを使います。「未読の記事を探して」などの依頼にはライブラリを使います。

外部を調べたくないときは入力欄の「Web」をオフにします。記事の質問、AI アシスタント、ライブラリへの質問でこの選択を共有し、端末やブラウザごとに記憶します。オフでも質問先の AI への送信と、確認した購読・保存操作は行えます。

調べたときは、回答下に検索語またはページの情報を表示します。出典を押すと元のページが開き、しおりを押すと「あとで読む」に保存できます。外部の情報から自動で購読や設定の変更を行うことはありません。

- 語句を選んで「これ何？」と質問すると、本文や会話の文脈から対象を特定します。検索時に [Ollama Web Search](https://docs.ollama.com/api/web-search) に送るのは、AI が作った短い検索語と件数です。検索語には選択した語句や記事の用語が含まれる場合があります。最大 5 件、各 1,600 文字までの抜粋を回答用の AI に渡します。
- 公開 HTTP(S) URL を 1 件添えて読み取りを依頼すると、ホストがそのページを取得します。取得対象は今回の質問で指定した URL に限ります。ログイン不要の HTML、プレーンテキスト、Markdown の先頭 1 万文字までを使います。非公開のリンクや秘密情報は入力しないでください。
- 検索には Web 検索に対応したログイン済みの Ollama と `ollama-cloud` ブリッジを利用できます。API で運用する場合は `OLLAMA_API_KEY` と課金上限を設定してください。URL の読み取りに Ollama は不要です。判断と回答には、記事・ライブラリそれぞれに設定済みの AI を使います。
- クライアントとホスト、ブリッジを同じ版に更新し、処理が終わってから稼働中の `yomu-ai@` サービスを再起動します。設定変更や端末の再登録は不要です。ホスト再起動で外部参照が中断された場合は二重課金を避けるため再送しません。中断した質問はもう一度送ってください。

### Linux サーバーで AI を動かす

Compose と同じ Linux マシンで、公式 CLI と Ollama を接続先ごとにユーザーサービスとして起動できます。Mac の電源が切れていても質問、翻訳、保存時の要約を処理できます。Android や iOS に API キーを入力する必要はありません。

1. Docker を使える一般ユーザーで Node.js 24、Bun、Python 3、systemd のユーザーサービスを用意します。ChatGPT は `codex login`、Claude は `claude auth login`、Gemini は `agy login` でログインします。Ollama Cloud は同じホストで Ollama を起動し、`ollama signin` でログインします。`ollama list` に使うモデルがなければ `ollama pull glm-5.2:cloud` でクラウド用のタグを登録します。
2. ホストの `.env` に `YOMU_BRIDGE_PROVIDERS=chatgpt,claude,gemini,ollama-cloud` を設定します。使わない接続先はこの設定と下のインストールコマンドの両方から外してください。
3. リポジトリ直下で次を実行します。ログアウト後も動かす場合は `loginctl enable-linger "$USER"` でこのユーザーの常駐を有効にします。

```sh
docker compose up -d --wait
bun install --production --frozen-lockfile --ignore-scripts
python3 infra/linux/install-ai.py chatgpt claude gemini ollama-cloud
systemctl --user status 'yomu-ai@*.service'
```

インストーラーは Compose のループバックポートを読み取り、`~/.config/yomu-ai/` に接続先ごとの設定とその接続先専用の認証ファイルを保存します。CLI のログイン情報は Linux 上のユーザーに残り、コンテナにマウントされません。アプリで同期し、「設定」→「AI の設定」→「デフォルト」で選びます。保存時の自動要約は同じ画面の「自動保存と要約」で選びます。

- リポジトリの場所、ポート、モデルの変更後は同じコマンドを再実行します。認証ファイルは再利用します。
- `ollama-cloud` は `ollama run` で `glm-5.2:cloud` を使います。`--cloud-model` で変更できます。画像対応の12月版 Flash と思考レベルを明示したモデルでは、ログイン済みの Ollama に JSON のテキストだけを渡し、記事中のファイルパスが添付されるのを防ぎます。ほかの CLI モデルはテキスト専用に限定します。推論前に `127.0.0.1:11434` のモデル一覧で接続先を確認します。API キーは不要です。失敗しても API キー方式やローカル推論に切り替えません。
- ローカル推論を使う場合だけ、`ollama pull qwen2.5:1.5b` を実行し、設定とインストールコマンドに `ollama` を追加します。ローカルモデルは `--model` で変更できます。ローカルから Cloud へ移行する場合は、処理中の依頼がないことを確認し、下記の停止手順で `ollama` を外してください。保存時の自動要約には新しい接続先を明示的に選びます。
- 起動時の接続結果は `journalctl --user -u yomu-ai@chatgpt -n 10` などで確認します。接続先の追加だけでは CLI のログイン状態や契約の利用枠は確認できません。
- 停止するには `systemctl --user disable --now yomu-ai@chatgpt` のように指定します。不要な接続先はホストの設定からも外して反映します。認証情報は「端末の管理」で対応する `linux-chatgpt` などを失効させ、再登録する場合は対応する JSON ファイルを退避してから再実行します。
- 別のマシンから移行するときは、処理中の依頼がないことを確認し、旧サービスを停止してください。同じ接続先を複数のマシンで起動すると、そのうち先に依頼を受け取ったマシンが処理します。

### AI の実行ファイルを管理する

Linux の `install-ai.py` と Mac 単体版のインストーラーは、初回にインストール済みの CLI をコピーします。Linux ではブリッジ用の Node.js も対象です。以降は mise で旧版を削除しても、yomu のコピーを使えます。認証情報は今までのホームディレクトリを参照します。Ollama Cloud は別途、ログイン済みの Ollama サービスが必要です。ローカルモデルの取得やサービスの設定変更は行いません。

```sh
# 配布元の CLI を更新した後、明示的に取り込む
python3 infra/ai_runtime.py update chatgpt
python3 infra/ai_runtime.py update gemini --source "$HOME/.local/bin/agy"
# 全ファイルの照合と起動検査、直前の版への切り替え
python3 infra/ai_runtime.py verify chatgpt
python3 infra/ai_runtime.py rollback chatgpt
```

- 対象は `chatgpt`、`claude`、`gemini`、`ollama-cloud`、`node` です。`install` で既存の登録を再利用し、起動用ファイルを再配置できます。CLI の更新は次回の起動から有効です。Node.js の変更後は処理中の依頼がないときに各ブリッジを再起動します。
- Linux は `~/.local/share/yomu/provider-runtimes`、Mac は `~/Library/Application Support/yomu/provider-runtimes` に OS と CPU ごとに現行版と直前の版、それぞれの復旧用コピーを保持します。実行には `/usr/bin/python3` 3.9 以降が必要です。Codex は npm 版のネイティブパッケージと補助ファイルも保管します。
- 取り込み時にはログイン情報を渡さずにバージョンと必須オプションを確認します。信頼できる配布元から導入してください。SHA-256 は取り込み時の内容との一致を検査するもので、配布元の署名検証は行いません。
- 起動時にファイルの欠落や変更を検知すると、内容を照合して復旧します。現行版を復旧できない場合は検査に通った旧版を使います。処理開始後のエラーで同じ依頼を再送することはありません。保管先を丸ごと失った場合は公式 CLI を導入して再度 `install` してください。

### Mac のログインを使う

Mac 単体で使う場合は[公式 CLI の設定](../docs/guide.md#契約中の-ai-を使う)だけで利用できます。

別のサーバーから呼ぶときは、ホストの `.env` に `YOMU_BRIDGE_PROVIDERS=chatgpt,claude,gemini,ollama` を設定し、次の例と合わせて不要な接続先を外してください。ブリッジは信頼するホストからの依頼を契約アカウントで処理します。

```sh
docker compose up -d --wait
docker compose exec -T host node services/host/admin.ts bridge my-mac chatgpt,claude,gemini,ollama
```

Mac の `nix develop` 内で `YOMU_ORIGIN` と発行した `YOMU_BRIDGE_TOKEN` を環境変数に設定します。接続先ごとに別のプロセスで起動します。CLI のパスは Mac 側だけで指定します。

```sh
YOMU_CODEX_CLI="$(python3 infra/ai_runtime.py install chatgpt)" node services/ai/bridge.ts chatgpt
YOMU_CLAUDE_CLI="$(python3 infra/ai_runtime.py install claude)" node services/ai/bridge.ts claude
YOMU_AGY_CLI="$(python3 infra/ai_runtime.py install gemini)" node services/ai/bridge.ts gemini
node services/ai/bridge.ts ollama qwen2.5:1.5b
```

Mac の停止中もホストは収集を続けます。対話の保留期限は 24 時間です。

### 自動処理の再開

「記事の選別」「あとで読むの要約」「RSS の要約・翻訳」「Web・Android・Apple 版の手動翻訳」は [Pulse](https://upamune.github.io/pulse/docs/blood/) で実行します。Docker のホストビルド、`nix develop`、`mise run setup` で Blood 製サーバーを用意します。手動で更新するときはホストの依存を入れ直し、`./engine/build.sh` に続けて `./engine/build-pulse.sh` を実行します。ホストは認証付きの子プロセスをループバックで起動します。ポートの公開やダッシュボードの設定は不要です。ネットワークから隔離した記事解析プロセスはこのサーバーに接続しません。

- [TypeScript ワーカー](../services/ai/workflows.ts) が選別、記事の準備、Web・Android・Apple 版の手動翻訳を各 1 件ずつ処理します。手動翻訳は先頭の最大3段落を先に返し、続きは最大12段落ずつ3並列で処理します。PLaMo は1段落ずつ送信します。後続の訳が先に届くと、暗号化して保存し、前の訳がそろった時点で順番に表示します。
- 選別と手動翻訳の各バッチの実行期限は 15 分、記事の準備は 1 時間です。再起動時は同じ実行 ID を使い、完了した要約や翻訳のまとまりを再利用します。処理中に送信が禁止された記事や、別の版に更新された記事への書き戻しは取り消します。
- ブリッジが受け取る前に待ち時間を超え、要求を取り消せた場合のみ、初回を含め最大 3 回まで試します。送信後に結果が分からなくなった場合は自動再送を止めます。再生成を手動で依頼すると再度料金が発生する場合があります。手動の質問、朝のブリーフィングの発行と配送は従来の処理です。
- 実行中の依頼と中間応答は yomu の SQLite に暗号化して保存し、処理終了時に削除します。Web・Android・Apple 版の手動翻訳は完了した段落の訳文も暗号化して保存します。1 件 512 KiB、全体で最大 64 件です。完了分は容量に応じて古いものから、停止中の分も最終更新から 7 日後に定期削除します。Pulse の履歴には記事本文や回答を書き込みません。復元は空のボリュームに本体 DB と鍵を戻し、実行履歴は新しく作ります。

#### Pulse v0.1.2 への更新

[v0.1.2 の bsqlite](https://github.com/upamune/pulse/releases/tag/v0.1.2) は新しい履歴 DB を必要とします。実行中の処理が終わってから本体 DB をバックアップし、ホストと Pulse を一緒に更新してください。起動時に `YOMU_DB` のパスに `.tempo-1002` を加えたファイルを新規作成し、以降の再起動でも使います。旧 `.tempo` とその付属ファイルは変更せず、旧バイナリと一緒に保管してください。ファイル名の変更や履歴のコピー、端末の再登録は不要です。

### 単体記事の購読への合流

ホストの初回起動時に SQLite に空の `feed_bindings` を追加します。既存データの一括変更や端末の再登録はありません。以後は購読時と巡回時に、RSS 側の項目 ID と元の記事 ID の対応を本文と同じトランザクションで記録します。以前の版へ戻すときは、同じ項目を新着として取り込まないよう巡回を止めてから、更新前のバックアップを下記の復元手順で新しいボリュームに戻します。

### ポッドキャストの再生位置の同期

更新前にバックアップを取ります。初回起動時にホストが SQLite の `clocks` に `writer` 列を追加します。既存の再生位置と版番号はそのまま残り、次の更新から保存した端末を記録します。端末の再登録は不要です。旧版に戻すときは「復元とロールバック」に従い、更新前のバックアップを新しいボリュームに復元してください。

## 日常の監視と保全

- `./infra/monitor.sh` は稼働中のホストに対しヘルス、1 時間を超えた巡回遅延、配送保留、空き容量 10% 未満、ホストプロセスのメモリ 1 GiB 超過を確認します。異常時は非ゼロで終了します。登録済み端末からは `GET /v1/monitor` でも状態を取得できます。サービスの起動状態は `docker compose ps` で確認できます。
- 公開購読の取得結果は圧縮・暗号化して合計 2 GB、最長 7 日間キャッシュします。90 日後に通常記事の本文を索引からも外します。ID、見出し、URL、印と既読状態、保存記事やハイライト・提案・会話が参照した版の本文は残ります。
- 別拠点をマウントし、`YOMU_BACKUPS` に保存先の絶対パス、`AGE_RECIPIENT` に age 公開鍵を指定して `./infra/backup.sh` を実行します。これらはホスト側シェルの環境変数です。日時付きの暗号化 SQLite ファイルを直近 7 世代保存します。取得キャッシュ、`.env`、署名鍵、Mac の認証情報は対象外です。`YOMU_KEY` と age 秘密鍵は別保管します。
- 例としてサーバーの cron に以下を登録し、終了ステータスを監視します。マウント先は実際の環境に合わせてください。復元は月に 1 回、新しいボリュームで試します。

```cron
*/5 * * * * cd /opt/yomu && ./infra/monitor.sh
15 2 * * * cd /opt/yomu && mountpoint -q /mnt/yomu && ./infra/backup.sh
```

## 復元とロールバック

更新前は現在のコミット、`YOMU_RELEASE`、対応する `.env` を控え、バックアップを取得します。旧イメージは動作確認が済むまで残します。新しいタグでビルドし、`/health`、巡回、今日の朝のブリーフィングの号の参照、端末の同期を確認します。

朝のブリーフィングへの更新では、初回起動時に廃止した定時便の古い号を閲覧できないよう整理し、未確定の配送を保留します。定時便向けだったメールと Webhook は無効になり、複数あった時刻は 1 つに縮めます。記事、印、読書位置、端末はそのままです。更新前に処理中の発行と配送がないことを確認し、データベースと `.env` をバックアップします。

1. 不具合があれば書き込みを止め、更新前の構成とイメージを用意します。復元用の作業ディレクトリには元と同じ `YOMU_KEY` が必要です。`docker compose images -q host` が空なら、対応するイメージを用意し `docker compose create host` でコンテナを作ります。
2. `AGE_IDENTITY` に age 秘密鍵ファイルのパスを設定し、`./infra/restore.sh "$file" yomu-recovery-20261227` を実行します。`file` は暗号化スナップショットです。実行のたびに未使用の名前を選びます。復号と整合性検査はネットワークのないコンテナで行い、成功すると `ok` を返します。
3. 本番のボリュームはそのまま保持します。切り替える場合のみ、次の定義を `.local/recovery.yaml` に置き、`docker compose stop` の後に `docker compose -f compose.yaml -f .local/recovery.yaml up -d --no-build --wait` を実行します。以後の Compose 操作でもこの指定を維持します。`down -v` は使用しません。

```yaml
volumes:
  data:
    external: true
    name: yomu-recovery-20261227
```

復元したバックアップに廃止した定時便の古い号や複数系列の設定が含まれていても、過去の履歴として扱い、配信を再開したり旧版のスケジュールへ戻したりしないでください。旧端末、MCP、ブリッジ、個人用 RSS の資格情報は、復元してもそのまま使い続けず、失効させて再登録・再発行します。未確定の配送は保留し、メールと Webhook は無効にします。再登録後にハイライトの出典、既読、朝のブリーフィングの号、送信記録を照合し、以前の受信分と突き合わせてから外部配信を再開してください。
