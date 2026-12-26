# API を運用する

本番では `mirai-sv-codex` でホストに接続します。FastAPI は `127.0.0.1:18097` で待ち受け、nginx が `api.geek-poc.asari194617.com` からの HTTPS を転送します。MariaDB 11.8 は Compose の内部ネットワークに置き、データを `geek-poc_mariadb` ボリュームに保存します。公開経路の構成は [Cloudflare と nginx の運用手順](cloudflare.md) に記載します。

## 開発環境で起動する

```sh
cp .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8000/healthz
curl -fsS 'http://127.0.0.1:8000/v1/spots?limit=2'
```

初回起動時に Alembic がスキーマを作成し、サンプルの寄り道スポットと投稿を投入します。サンプルデータの投入処理は、初回に成功したデータベースではスキップします。実際の利用者が追加・削除したデータには触れません。

端末から開発用 API に接続する場合は `API_BIND` とモバイルの `EXPO_PUBLIC_API_URL` を設定します。端末から到達できるプライベートアドレスを指定してください。

## 継続的にデプロイする

GitHub Actions がマージ後の `main` で `api`、`mobile`、`mariadb`、`deploy-ready` を実行します。本番ホストの systemd タイマーは GitHub API で、署名が検証済みの最新コミットと同じ SHA のワークフローが成功したことを約 5 分ごとに確認します。そのコミットだけから API イメージをビルドします。リポジトリと CI の結果は公開設定を前提としています。

本番ホストでは、承認済みのリポジトリを展開したディレクトリから次を実行します。

```sh
sudo -n bash deploy/install.sh
sudo -n systemctl enable --now geek-poc-deploy.timer
sudo -n systemctl start geek-poc-deploy.service
```

インストーラーは初回だけ、データベース用パスワードと利用者登録用の招待コードを生成して `/etc/geek-poc/runtime.env` に保存します。権限は root の読み書きに限ります。登録用のコードはテスターへ安全な経路で共有してください。サーバー側の地図プレビューを有効にする場合は、同ファイルに `GOOGLE_MAPS_API_KEY` と `GOOGLE_MAPS_URL_SIGNING_SECRET` を設定します。Web 版の配信元が決まった場合は、`CORS_ORIGINS` に必要なオリジンのみをカンマ区切りで設定します。

デプロイ設定を更新する場合は、コードレビューと CI が通ったリビジョンの `deploy/install.sh` を再実行します。実行中のサービスに環境設定だけを反映する場合は、デプロイ処理が走っていないことを確認し、次のコマンドで API を再作成します。

```sh
ssh mirai-sv-codex
commit=$(sudo -n cat /var/lib/geek-poc/current-commit)
sudo -n env API_IMAGE="geek-poc-api:$commit" docker compose \
  --env-file /etc/geek-poc/runtime.env \
  -f /etc/geek-poc/compose.yml -f /etc/geek-poc/compose.production.yml \
  up -d --no-deps --no-build --wait api
```

MariaDB の環境変数は、空のデータディレクトリで初期化するときに使用されます。稼働中の DB パスワードを変更する場合は、MariaDB 側のユーザー情報も同時に変更してください。

## 稼働状況と更新結果を確認する

```sh
ssh mirai-sv-codex
sudo -n systemctl list-timers geek-poc-deploy.timer
sudo -n journalctl -u geek-poc-deploy.service -n 60 --no-pager
sudo -n cat /var/lib/geek-poc/current-commit
curl -fsS http://127.0.0.1:18097/healthz
curl -fsS https://api.geek-poc.asari194617.com/healthz
```

## API の切り替えに失敗した場合

旧版の起動とホストからの `/healthz` がともに成功すると、切り戻し結果は `restored` です。`failed` は旧版も応答を確認できなかった場合、`unavailable` は初回配布で旧版がない場合です。いずれも systemd の journal に `deployment_switch_failed` をエラーとして記録します。サービスの環境変数 `DEPLOY_NOTIFY_COMMAND` に通知コマンドの絶対パスを設定すると、標準入力に `event`、`target_sha`、`previous_sha`、`rollback` を含む JSON を1回渡します。

対象 SHA の記録が残っている間、タイマーは同じ版を配布しません。別の署名・CI 検証済み SHA は自動で配布します。切り替え前の通信やビルドで失敗した場合は、次回も通常どおり再試行します。

1. journal に記録された SHA を変数 `sha` に設定し、`sudo -n cat "/var/lib/geek-poc/failed-deployments/$sha"` の内容を照合します。処理中断時は `pending` のまま残るため、実行中のイメージと内外の `/healthz` を確認し、必要なら旧版を起動します。
2. 失敗の原因を取り除き、同じ SHA を再試行する場合だけ、下記の変数に対象 SHA を設定して実行します。ロックを取れない場合は進行中の処理が終わるまで待ちます。再試行でも最新の main、署名、CI を確認します。

```sh
sha='<対象SHAの40文字>'
dir=/var/lib/geek-poc/failed-deployments
if [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  sudo -n flock -n /var/lib/geek-poc/.deployment.lock \
    mv -- "$dir/$sha" "$dir/$sha.$(date -u +%Y%m%dT%H%M%SZ).retry" &&
    sudo -n systemctl start geek-poc-deploy.service
fi
```

デプロイは移行前に DB をダンプし、root だけが読める `/var/lib/geek-poc/pre-deploy.sql.gz` に保存します。初回以降は、新しい API がヘルスチェックに失敗すると直前の API イメージを再起動します。同じ稼働中リビジョンからの再試行では、最初のバックアップを保持します。DB を巻き戻す必要がある場合は、ログを確認してから別インスタンスへの復元を検証してください。スキーマ変更は直前の API からも使えるように設計してください。

## 通報された投稿を確認する

ホスト上で、アプリに割り当てた MariaDB ユーザーとして対話セッションを開きます。接続情報はコンテナ内で読み込みます。

```sh
sudo -n docker compose --env-file /etc/geek-poc/runtime.env \
  -f /etc/geek-poc/compose.yml -f /etc/geek-poc/compose.production.yml \
  exec db sh -ec '
    export MYSQL_PWD="$MARIADB_PASSWORD" MYSQL_HISTFILE=/dev/null
    exec mariadb --user="$MARIADB_USER" "$MARIADB_DATABASE"
  '
```

`post_id` と `reporter_id` の組で通報を特定します。理由と本文の冒頭を照合し、処理結果は運用者のみが読める記録に残してください。

```sql
SELECT r.post_id, r.user_id AS reporter_id, r.created_at AS reported_at_utc,
       r.reason, p.user_id AS author_id, LEFT(p.body, 200) AS excerpt
FROM post_reports AS r
JOIN posts AS p ON p.id = r.post_id
ORDER BY r.created_at DESC, r.post_id, r.user_id
LIMIT 50;
```

削除が必要な場合は、確認した ID を `NULL` の箇所に設定し、対象の通報が付いている投稿を 1 件だけ削除します。削除件数が 1 件で、投稿 ID が作業記録と一致する場合に `COMMIT` を実行してください。それ以外は `ROLLBACK` を実行します。対象の投稿に付いたいいねと通報も、外部キーの制約に従って削除されます。

```sql
SET @post_id = NULL;
SET @reporter_id = NULL;
START TRANSACTION;
SELECT id, user_id, body FROM posts WHERE id = @post_id FOR UPDATE;
DELETE FROM posts
WHERE id = @post_id AND EXISTS (
  SELECT 1 FROM post_reports WHERE post_id = @post_id AND user_id = @reporter_id
);
SELECT ROW_COUNT() AS removed_posts;
```
