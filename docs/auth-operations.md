# メールとパスキーで認証する

## 開発端末で確認する

`docker compose up --build --wait` で API・MariaDB と Mailpit を起動します。開発用のメールは [Mailpit の受信箱](http://127.0.0.1:8025) に届きます。Expo Web を `http://localhost:8081` で起動し、同じブラウザーで受信箱からリンクを開きます。別のポートを使う場合は、`.env` の `EMAIL_LINK_BASE_URL` と `CORS_ORIGINS` に開発用のオリジンを設定します。API の検証ページから Expo Web に案内する場合は、同じ `.env` の `EMAIL_WEB_APP_ORIGIN` に Expo Web のオリジンを設定します。

メールのリンクは発行から15分以内に一度だけ使えます。初回はメールを確認してから表示名とユーザーIDを登録します。招待コードを設定した環境では、初回登録時にコードも入力します。既に利用中の方でメールを未連携の場合は、ログイン済みの端末のアカウント画面から連携できます。パスキーの追加とログインは iOS アプリで利用できます。Web のセッションはタブのメモリに保持されます。メールを連携するときは、iOS アプリを使うか、Web で同じオリジンとタブのログイン状態が保たれた状態でリンクを確認します。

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
