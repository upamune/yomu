# yomu for Android

Android 9 以降に対応した Kotlin / Jetpack Compose アプリ。登録済みの端末は 指定した HTTPS サーバーから記事を同期します。

## Obtainium

1. [Obtainium](https://github.com/ImranR98/Obtainium) の「アプリを追加」で `https://github.com/upamune/yomu` を入力します。下の QR コードを Android で開いても追加できます。
2. 配信元が GitHub、対象が yomu であることを確認し、追加してインストールします。初回は Android が求めた場合に Obtainium からのインストールを許可します。
3. 次回以降は Obtainium で更新を確認できます。公開リポジトリなので個人用トークンや APK の絞り込みは不要です。

![Obtainium で yomu を追加](obtainium.png)

[最新の安定版](https://github.com/upamune/yomu/releases/latest) には署名済み APK が 1 個あります。配布用のパッケージ名は `app.yomu`、署名証明書の SHA-256 は `f18d0a3eb702026d72559f1cb14a2838e9f7d3aceb0f48948bdc945ba928f614` です。Debug 版は別アプリで、登録情報や未送信の操作は引き継ぎません。サーバーへの登録には別途使い切りコードが必要です。

## AI プロバイダー

「ライブラリ」→「設定」→「AI の設定」→「デフォルト」で[共通の接続先とモデル](../../docs/guide.md#用途ごとに-ai-を選ぶ)を選びます。候補はサーバーから同期します。[Linux サーバーで AI を動かす](../../infra/README.md#linux-サーバーで-ai-を動かす)場合も、[Mac のログインを使う](../../infra/README.md#mac-のログインを使う)場合も、Android にパスワードや API キーを入力する必要はありません。

保存時の自動要約は「設定」→「AI の設定」→「自動保存と要約」で別に指定します。「送信しない」を選ぶと、保存しただけで記事が AI に送られることはありません。

## あとで読む

v0.1.4 の URL 保存と自動処理には対応するホストが必要です。Android の共有先で yomu を選び、「あとで読むに追加」を押します。「購読」タブに切り替えると同じ URL でフィードを探せます。購読中の記事はしおりで同じ一覧に追加できます。読み終えたら記事末から次へ。キーボードでは L で URL 追加、G → S で一覧、E で読了です。[自動追加と AI の設定](../../docs/guide.md#あとで読む) はどちらも任意です。

[「設定」→「AI の設定」→「要約と翻訳の自動生成」](../../docs/guide.md#rss-の要約と翻訳) で、保存前に日本語の要約と訳文を作るフィードやフォルダを選べます。

## 読書中の操作

折りたたみ端末などで記事と一覧が並んでいるときは、本文左上のボタンで一覧を隠したり戻したりできます。画面を分断するヒンジがあるときは、本文を片側に収めます。

下部の翻訳アイコンで「原文と日本語を並べる」を選ぶと、広い本文では左右、狭い本文では段落ごとに上下に並べます。赤い線が付くのが訳文です。上部に翻訳済みの段落数が出ます。ホストが受け付けた翻訳は、画面をロックしてもアプリを閉じても続きます。復帰後に自動で訳文を取得します。止めたいときは「一時停止」を押します。送信済みの処理は完了する場合があります。「この段落だけ翻訳」は選択中または表示中の段落に使えます。翻訳には最新のホストが必要です。

訳文を長押しして選択し、下部の「ハイライトを追加」から注釈やタグと一緒に保存できます。原文と訳文には別々に線を引けます。「ライブラリ」→「ハイライト」で「訳文」と付いた引用を押すと、保存した時点の訳文と対応する原文の段落が開きます。

吹き出しを押すと、狭い画面では下から質問シートが開きます。広い画面では記事一覧が一時的に隠れ、本文の右に質問欄が並びます。回答の出典を押すと、同じ記事の同じ版なら質問欄を残したまま本文が該当段落に移動します。質問欄を閉じると一覧の表示が元に戻ります。

入力途中でも画面幅を変えられます。引用を外すと記事全体に質問できます。長い対話は全画面に展開できます。回答を Wiki に保存するときは出典と差分を確認して承認します。翻訳・質問・Wiki には用途別のプロファイルを使い、指定がなければ標準を使います。

ハードウェアキーボードを使えるときだけ、操作の横にキーを表示します。Ctrl K でコマンド、? で一覧を開きます。1 / 2 / 3 は表示切り替え、T は段落訳、A は質問です。H はハイライトの追加、N は注釈の一覧、Q はライブラリ全体への質問です。G に続けて A / U / S / E / D / P / F / W を押すとライブラリ内を移動できます。

## ビルドとテスト

リポジトリ直下で次のコマンドを実行します。Nix が JDK 21、GitHub CLI、ホスト側の依存を揃えます。Gradle はリポジトリ内の Wrapper を使います。

```sh
nix develop .#android -c mise run android
```

このコマンドは Android SDK 36 と Build Tools 36.0.0 を `ANDROID_HOME`、`ANDROID_SDK_ROOT`、OS の標準ディレクトリの順に探します。SDK も Nix で取得する場合は、[Android SDK のライセンス](https://developer.android.com/studio/terms)を確認して同意した場合に限り、次のコマンドを使えます。エミュレーター、システムイメージ、NDK は含みません。

```sh
NIXPKGS_ACCEPT_ANDROID_SDK_LICENSE=1 nix develop --impure .#android -c mise run android
```

ホストとの結合試験には `nix develop .#android` でシェルに入り、次の手順の `cd apps/android` から実行します。Nix を使わない場合は JDK 21、Android SDK 36、Build Tools 36.0.0 を準備し、`ANDROID_HOME` を SDK ディレクトリに設定して先頭から実行します。

```sh
bun install --frozen-lockfile
./engine/build.sh
cd apps/android
./gradlew -PwithHost :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleRelease
```

- `-PwithHost` を付けると、[HostTest](app/src/hostTest/java/app/yomu/HostTest.kt) が Node の API と Blood を起動します。一時 SQLite を使い、ネットワーク取得は固定データ、AI は mock に差し替えています。登録コードの再利用拒否、同期、既読の重送、引用、Wiki 提案の承認と削除差分、端末失効を検査します。
- Android 単独の開発には `./gradlew :app:testDebugUnitTest :app:assembleDebug` が使えます。JVM テストは 9 件です。
- Debug は `app.yomu.debug`、Release は `app.yomu` で別のデータを使います。Gradle の出力は未署名で、配布時に専用の署名機で署名します。

### 安定版を公開する

リポジトリ直下の `VERSION` を tagpr のリリース PR で更新します。Android の versionName はこの値、versionCode は major × 1,000,000 + minor × 1,000 + patch です。旧版 v0.1.4 の公開 APK は versionCode 5 です。

リリース PR は squash または merge commit でマージしてください。tagpr がタグと下書きの Release を作り、[配布ワークフロー](../../.github/workflows/release.yml) が署名済み APK、Apple 版、判定エンジンと SHA256SUMS をまとめて公開します。公開前に APK のパッケージ名、署名、バージョン、アラインメントを照合します。

- ローカルでは `nix develop .#android -c mise run android:release` でテスト、Lint、ビルド、署名を行い、`.local/release-assets/` に保存します。
- `nix develop .#android -c node apps/android/release.mjs --verify` で最新の公開 APK を検査できます。この検査に署名鍵は不要です。
- CI は `release-signing` Environment の `YOMU_ANDROID_KEYSTORE_BASE64` と `YOMU_ANDROID_PASSWORD` を署名ステップだけで使います。Gradle には渡しません。

署名鍵は `~/.android/yomu/release.p12`（権限 600、別名 `yomu`）、パスワードは macOS キーチェーンのサービス `app.yomu.release`、アカウント `yomu` に保管します。別の署名機では `YOMU_ANDROID_KEYSTORE` と `YOMU_ANDROID_PASSWORD_FILE` に同じ鍵とパスワードの非公開ファイルのパスを指定できます。更新には同じ鍵が必要です。両方を安全にバックアップし、Git や CI ログに含めないでください。

## 使い始める

1. アプリをインストールします。開発時は `./gradlew :app:installDebug` を使えます。
2. 登録済みの端末の「設定 → 端末の登録・失効」で登録コードを発行します。初回はサーバーの管理コマンド `node services/host/admin.ts pair` を使います。
3. サーバー URL にオリジンを入力します。登録コードは直接入力するか、カメラのボタンから QR を読み取ります。
4. ブラウザーから URL を「共有 → yomu」で渡すか、記事一覧の「＋」から登録します。フィードがなければ一覧から記事を 2 件選び、抽出結果を確認して登録します。
5. 本文の段落を長押しして選択し、下部の対話または Wiki ボタンを押します。引用は記事の版と段落に結び付きます。選択解除には「×」を使います。

端末鍵は Android Keystore に作成します。認証情報とオリジンはこの鍵でまとめて暗号化します。記事・下書き・操作キューはアプリ専用 SQLite に保存し、バックアップと端末移行から除外します。画像は認証付きのサーバープロキシから取得し、ディスクにはキャッシュしません。オフラインでも同期済み本文は読めます。サインアウトは未送信の操作も消去します。

一覧・本文・対話の状態は画面レイアウトから独立しています。WindowManager が報告するヒンジの位置と Compose Adaptive の卓上判定を使い、画面幅と文字サイズに応じて一列・二列・三列を切り替えます。折りたたむ前に開いた記事は新しい版を受信しても固定され、「最新版を開く」で切り替えます。

キーボード操作は J / K で移動、S で保存、M で既読切替、F でスター、R で印の調整、/ で検索、? で一覧です。

## ローカルの結合試験

リポジトリ直下で `node apps/android/qa/integration.mjs` を起動し、別の端末で `adb reverse tcp:4838 tcp:4838` を実行します。Debug 版のサーバーには `http://127.0.0.1:4838`、登録コードには起動時に表示される値を使います。平文 HTTP は Debug のループバックだけ許可しています。通常のサーバーでは HTTPS を使用します。

## 画面の回帰確認

`apps/android` で以下を実行します。開発データ専用のエミュレーターを選択してください。

```sh
adb reverse tcp:4837 tcp:4837
python3 qa/fixtures.py
```

Debug 版の初回登録画面と、開発用受信箱に接続中の設定画面で Demo data、Worst case、Empty、One、1,000 rows を選べます。選択するとループバックのテストサーバーに登録して、通常の同期経路からデータを読み込みます。モード変更時は開発データを初期化します。実運用サーバーへの登録中には切り替えを表示しません。Release にはこれらの選択肢もテストデータも含めません。

### 検証した操作と範囲

Pixel Fold の API 36 Google APIs イメージで以下を確認しました。

| 操作 | 結果 |
| --- | --- |
| 展開 → 選択 → 閉じる → プロセスを停止して再起動 | 以前はフォーカス喪失時にテキスト選択が解除。修正後は段落、選択開始・終了位置、記事・版を保持 |
| 選択した状態で質問を入力 → 展開 → 再起動 | 保存された質問と選択部分を復元 |
| 画面を回転し、半開きに変更 | 上部に本文、下部に操作と入力欄を表示 |
| オフラインで未読と手動の印を変更し、再起動後に再接続 | SQLite 上の未送信数は 2 → 2 → 0、受信側で各操作を 1 回記録 |
| 320 dp・文字 200%・ダークモード | 長い URL、長い購読先名、未読・スター・保存の同時表示でも一覧の操作と時刻を維持 |
| 1,000 件、1 件、空、画像取得失敗、見出しなし | 件数と空の案内、画像なしでの表示、「無題」を確認 |
| URL を共有 | 登録画面に URL を転記。候補を探す前に自動取得しない |

実機の Galaxy Z Fold、分割ウィンドウ、TalkBack、QR の実撮影、実プロバイダーは未検証です。エミュレーター試験後に加えたキーボード操作と見出しの折り返し調整はビルドのみ確認しています。テキスト選択は 1 段落内、一覧から AI に送る対象は上位 50 件までです。
