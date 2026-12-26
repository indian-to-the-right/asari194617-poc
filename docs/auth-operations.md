# メールとパスキーで認証する

## 開発端末で確認する

`docker compose up --build --wait` で API・MariaDB と Mailpit を起動します。開発用のメールは [Mailpit の受信箱](http://127.0.0.1:8025) に届きます。Expo Web を `http://localhost:8081` で起動し、同じブラウザーで受信箱からリンクを開きます。別のポートを使う場合は、`.env` の `EMAIL_LINK_BASE_URL` と `CORS_ORIGINS` に開発用のオリジンを設定します。API の検証ページから Expo Web に案内する場合は、同じ `.env` の `EMAIL_WEB_APP_ORIGIN` に Expo Web のオリジンを設定します。

メールのリンクは発行から15分以内に一度だけ使えます。初回はメールを確認してから表示名とユーザーIDを登録します。招待コードを設定した環境では、初回登録時にコードも入力します。既に利用中の方でメールを未連携の場合は、ログイン済みの端末のアカウント画面から連携できます。パスキーの追加とログインは iOS アプリで利用できます。Web のセッションはタブのメモリに保持されます。メールを連携するときは、iOS アプリを使うか、Web で同じオリジンとタブのログイン状態が保たれた状態でリンクを確認します。

## パスワード版から移行する

配布済みのパスワード版は、ログイン時の404を「指定した情報が見つかりません」、登録時の422を「入力内容を確認してください」と表示します。表示文はアプリに組み込まれているため、API側の変更だけでは案内を届けられません。

1. 切替前に、メール連携に対応したビルドを対象の内部テスターが入手できることと、[TestFlightのフィードバックを受け取れること](https://developer.apple.com/jp/help/app-store-connect/test-a-beta-version/view-tester-feedback)を確認します。旧ビルドだけでテストしている人も含めて、招待時の連絡経路で下の案内を個別に送ります。日時とビルド番号を確定し、送信範囲を記録します。切替後に案内漏れが分かった場合は、切替済みと明記して同じ経路で知らせます。
2. [移行と復旧の案内](https://api.geek-poc.asari194617.com/auth/migration)はサインインせずに開けます。公開前に告知する場合は、リンクの代わりに下の手順を全文載せます。連携期限は各セッションの失効時点です。更新で有効期限は延びません。
3. 復旧希望を受けたら、招待時から使っている本人との個別連絡経路で確認します。公開プロフィール、申告されたユーザーID、TestFlightへの参加だけで旧アカウントの所有を認定しません。本人と旧アカウントの対応を確認できない場合は、メールアドレスや認証情報を変更せずに担当者へ引き継ぎます。パスワードやリンクの転送は求めません。

### 内部テスター向けの案内文

> よりみちライドは［切替日時・日本時間］からメールでログインする方式に変わります。旧版でログインや登録に失敗する場合も、TestFlightで「よりみちライド」を開き、［ビルド番号］以降に更新してください。
>
> すでにログインしている方は、アプリを削除したりログアウトしたりせず、今のログインの有効期限が切れる前にメールを登録してください。更新後、同じiPhoneで「管理する」→「メールアドレスを登録する」から自分のアドレスにリンクを送り、届いたリンクをそのiPhoneで開きます。
>
> メール未登録でログインできない場合は、新規登録をせずにTestFlightの「よりみちライド」のフィードバック、または招待担当者への個別連絡で「アカウント復旧希望」とお知らせください。本人確認の手順をご案内します。パスワード、招待コード、メールのリンクや画面の写真は送らないでください。

## 本番でメールを有効にする

1. Resend で `dev.resend.iy0306.com` の送信を確認し、このドメインに限定した送信専用 API キーを発行します。このドメインの開封追跡とクリック追跡は無効にします。[Resend の API キーの権限](https://resend.com/docs/dashboard/api-keys/permissions)
2. 既存環境を更新する場合は、マージ前に `sudo -n systemctl disable --now geek-poc-deploy.timer` で自動デプロイを一時停止します。実行中のデプロイがあれば完了を待ちます。
3. `sudoedit /etc/geek-poc/runtime.env` で次の値を設定します。API キーはリポジトリや作業ログへ出さず、生成済みの招待コードと DB 設定を保持します。

```dotenv
MAIL_FROM="よりみちライド <noreply@dev.resend.iy0306.com>"
EMAIL_LINK_BASE_URL=https://api.geek-poc.asari194617.com
EMAIL_WEB_APP_ORIGIN=
APPLE_TEAM_ID=5598D77RL9
RESEND_API_KEY=<発行した送信専用キー>
FORWARDED_ALLOW_IPS=<geek-poc_defaultのIPv4ゲートウェイ>
```

別途 HTTPS の Web アプリを配信した場合は、`EMAIL_WEB_APP_ORIGIN` と `CORS_ORIGINS` にそのオリジンを設定できます。`APPLE_TEAM_ID` はアプリをコード署名した Apple Developer チームと合わせます。`FORWARDED_ALLOW_IPS` は `sudo -n docker network inspect geek-poc_default --format '{{(index .IPAM.Config 0).Gateway}}'` で取得した IP を1つ設定します。nginx は転送元 IP を自身の接続情報で上書きし、Uvicorn はこのゲートウェイからの転送ヘッダーだけを信頼します。[Uvicorn のプロキシ設定](https://uvicorn.dev/deployment/#proxies-and-forwarded-headers)

新規ホストでは、設定ファイルを生成するために承認済みリビジョンで `sudo -n bash deploy/install.sh` を一度実行します。必須設定を入力するまでは Compose の検証で停止します。ネットワークがまだない場合は `FORWARDED_ALLOW_IPS=127.0.0.1` を一時設定し、Compose の `db` サービスだけを起動してゲートウェイを取得します。API を公開する前に取得した IP へ置き換えます。

更新した公式ルートと iOS の関連付けは [Universal Links とパスキーの設定手順](apple-association.md) に沿って検証します。続いて、レビューと CI を通ったリビジョンから `sudo -n bash deploy/install.sh` を実行して本番 Compose を配置し、[nginx の運用手順](cloudflare.md) に沿って同じリビジョンの専用設定を検証・反映します。最後に [運用手順](operations.md#継続的にデプロイする) に従ってタイマーを再開します。本番 Compose は Mailpit を含まず、API は Resend の HTTPS API を使います。

## ログと送信状況を確認する

検証リンクのトークンは URL のフラグメントに置き、アプリが読み取った後に API へ POST します。アプリ用 nginx のアクセスログはパスだけを記録し、Uvicorn はアクセスログを出力しません。

認証の送信・検証が一時停止された場合は、同じメールアドレスや接続元からの連続リクエストが落ち着いてから試します。送信エラーが続く場合は、Resend の送信ドメインとキーの権限、送信状況を管理画面で確認します。CI は Mailpit で受け取ったメールから登録までを検証します。実際のメール配送と iPhone のリンク起動は、設定更新後に許可を得たテストアドレスと端末で確認します。
