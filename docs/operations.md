# API を運用する

本番では `mirai-sv-codex` でホストに接続します。Go API は `127.0.0.1:18097` で待ち受け、nginx が `api.geek-poc.asari194617.com` からの HTTPS を転送します。MariaDB 11.8 は Compose の内部ネットワークに置き、データを `geek-poc_mariadb` ボリュームに保存します。公開経路の構成は [Cloudflare と nginx の運用手順](cloudflare.md) に記載します。

## 開発環境で起動する

```sh
cp .env.example .env
docker compose up --build --wait
curl -fsS http://127.0.0.1:8000/healthz
curl -fsS 'http://127.0.0.1:8000/v1/spots?limit=2'
```

初回起動時に Go API のマイグレーションがスキーマを作成し、サンプルの寄り道スポットと投稿を投入します。サンプルデータの投入処理は、初回に成功したデータベースではスキップします。実際の利用者が追加・削除したデータには触れません。旧版からの更新時は `alembic_version` の既存リビジョンを引き継ぎます。

端末から開発用 API に接続する場合は `API_BIND` とモバイルの `EXPO_PUBLIC_API_URL` を設定します。端末から到達できるプライベートアドレスを指定してください。

## 継続的にデプロイする

GitHub Actions がマージ後の `main` で `api`、`mobile`、`mariadb` を実行します。`publish-api` が同じコミットから本番用の `linux/amd64` イメージを作り、`ghcr.io/indian-to-the-right/yorimichi-ride-api` に登録します。作成したイメージのダイジェストを、その CI 実行と結び付けてコミットに記録します。

本番ホストの systemd タイマーは約5分ごとに、署名が検証済みの最新コミットで `api`、`mobile`、`mariadb`、`publish-api`、`deploy-ready` が成功したことを確認します。本番ホストは、その実行が記録したダイジェストでイメージを取得し、イメージに記録されたソースとコミットを検証して起動します。リポジトリと CI の結果は公開設定を前提としています。

本番ホストでは、承認済みのリポジトリを展開したディレクトリで `sudo -n bash deploy/install.sh` を実行します。

GHCR のパッケージが非公開の場合は、本番ホストでパッケージを読めるアカウントの `read:packages` トークンを登録します。資格情報の保存先はインストーラーが作成した `/var/lib/geek-poc/docker` です。トークンは標準入力から `sudo -n env DOCKER_CONFIG=/var/lib/geek-poc/docker docker login ghcr.io --username <GitHubアカウント> --password-stdin` に渡します。登録後は `/var/lib/geek-poc/docker/config.json` を root の読み書きに限り、トークンの更新時は同じ保存先を使います。

本番ホストで定期デプロイを起動します。

```sh
sudo -n systemctl enable --now geek-poc-deploy.timer
sudo -n systemctl start geek-poc-deploy.service
```

インストーラーは初回だけ、データベース用パスワードを生成して `/etc/geek-poc/runtime.env` に保存します。権限は root の読み書きに限ります。サーバー側の地図プレビューを有効にする場合は、同ファイルに `GOOGLE_MAPS_API_KEY` と `GOOGLE_MAPS_URL_SIGNING_SECRET` を設定します。Web 版の配信元が決まった場合は、`CORS_ORIGINS` に必要なオリジンのみをカンマ区切りで設定します。

利用者は本番と開発のどちらでも、メールの確認後にアカウントを作れます。旧設定の `REGISTRATION_CODE` と `REQUIRE_REGISTRATION_CODE` は使いません。

自動デプロイはイメージの取得前に、対象コミットの `compose.yml` と `compose.production.yml` が導入済みのファイルと完全に一致するか照合し、Compose で必須設定を検証します。コメントだけの変更も検出します。不一致や構成エラーがあれば、DB と実行中の API に触れずに停止します。ログには対象 SHA と確認先を記録し、構成の値はログから除外します。

この検査の初回導入時と、設定の差異で停止したときは以下の手順で更新します。

1. `sudo -n systemctl stop geek-poc-deploy.timer` で定期処理を止め、実行中のデプロイが完了するまで待ちます。インストーラーとデプロイは同じロックを使います。
2. レビューと CI が通った対象 SHA を展開し、両ファイル内の `${変数名:?…}` と [認証の設定手順](auth-operations.md) を確認します。`sudoedit /etc/geek-poc/runtime.env` で不足する項目を設定し、既存の認証情報と DB 設定を保持します。
3. その SHA から上記のインストールと起動のコマンドを順番に実行します。インストーラーは新しい設定の検証に成功してから構成を置き換えます。失敗時は旧版が稼働したままなので、設定を直して再実行します。
4. 下記の確認手順で稼働 SHA、タイマーと API の状態を確認します。

実行中のサービスに環境設定だけを反映する場合は、デプロイ処理が走っていないことを確認し、次のコマンドで API を再作成します。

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

本番への反映が遅れた場合の通知先と判定時間は[デプロイの遅延監視](deploy-monitor.md)で設定します。

```sh
ssh mirai-sv-codex
sudo -n systemctl list-timers geek-poc-deploy.timer
sudo -n journalctl -u geek-poc-deploy.service -n 60 --no-pager
commit=$(sudo -n cat /var/lib/geek-poc/current-commit)
printf '%s\n' "$commit"
sudo -n docker image inspect --format '{{json .RepoDigests}}' "geek-poc-api:$commit"
curl -fsS http://127.0.0.1:18097/healthz
curl -fsS https://api.geek-poc.asari194617.com/healthz
```

## API の切り替えに失敗した場合

旧版の起動とホストからの `/healthz` がともに成功すると、切り戻し結果は `restored` です。`failed` は旧版も応答を確認できなかった場合、`unavailable` は初回配布で旧版がない場合です。いずれも systemd の journal に `deployment_switch_failed` をエラーとして記録します。サービスの環境変数 `DEPLOY_NOTIFY_COMMAND` に通知コマンドの絶対パスを設定すると、標準入力に `event`、`target_sha`、`previous_sha`、`rollback` を含む JSON を1回渡します。

対象 SHA の記録が残っている間、タイマーは同じ版を配布しません。別の署名・CI 検証済み SHA は自動で配布します。イメージを取得できなかった場合は、次のタイマー起動時に再試行します。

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

デプロイは移行前に DB をダンプし、root だけが読める `/var/lib/geek-poc/pre-deploy.sql.gz` に保存します。初回以降は、新しい API がヘルスチェックに失敗すると直前のコミットの Compose 設定で、その API イメージを再起動します。同じ稼働中リビジョンからの再試行では、最初のバックアップを保持します。DB を巻き戻す必要がある場合は、ログを確認してから別インスタンスへの復元を検証してください。スキーマ変更は直前の API からも使えるように設計してください。

## 期限切れのセッションを削除する

失効したセッションに履歴としての追加の保持期間は設けません。1時間ごとのジョブが、ジョブ開始時点で有効期限に達したセッションを削除します。1トランザクションで最大500件、1回で最大10,000件を処理し、残りは次回に持ち越します。有効なセッションやアカウントは対象外です。

この機能を含むAPIイメージの稼働を確認し、同じリビジョンの `deploy/install.sh` を実行してからタイマーを有効にします。既存の外部ジョブで同じ処理を運用している場合は、重複を避けるため運用手順に記録し、利用する定期処理を一つにします。

```sh
sudo -n systemctl enable --now geek-poc-session-cleanup.timer
sudo -n systemctl start geek-poc-session-cleanup.service
sudo -n journalctl -u geek-poc-session-cleanup.service -n 20 --no-pager
```

実行結果の `expired_sessions_deleted` には削除件数だけが出ます。デプロイのロックを60秒以内に取得できなかった場合、処理は削除を開始せず失敗します。デプロイ完了後に手動実行するか、次の定期実行を待ちます。この機能を含まないAPIイメージに長期間戻す場合は、タイマーを停止し、対応イメージが再び稼働してから有効にします。

## ホスト外から公開 HTTPS を監視する

既存の外形監視があれば、その確認間隔、判定条件、通知先と復旧確認の手順を運用記録にまとめます。GitHub Actions の `Public HTTPS monitor` を使う場合は、監視通知専用の Issue を作り、担当者がその Issue を購読します。リポジトリの Actions 変数 `PUBLIC_HTTPS_MONITOR_ISSUE` に Issue 番号を設定すると監視を開始します。

GitHub のホステッドランナーは約5分ごとに公開 HTTPS の `/healthz` を検査します。証明書を検証し、リダイレクト先をたどらず、HTTP 200 で JSON の `status` が `ok` の場合を正常と判定します。失敗は30秒間隔で再確認し、3回続くと障害を通知します。障害の継続中は重複通知せず、正常応答に戻ったときに復旧を1回通知します。通知先は専用 Issue です。応答本文や認証情報はコメントに含めません。

- 初回設定後は Actions で既定ブランチの `Public HTTPS monitor` を手動実行し、実行結果を確認します。定期実行には遅延があり、公開リポジトリで60日間活動がないと停止するため、実行履歴も確認してください。[GitHub Actions の定期実行](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- 障害時はまず外部から HTTPS の `/healthz` を確認します。ホスト内の HTTP が正常なら、DNS、TLS 証明書、nginx の順に公開経路を確認します。修復後は専用 Issue の復旧コメントと、次回の正常終了を確認します。
- プロキシの障害と復旧通知は、`python3 -m unittest discover -s .github/scripts -p test_public_https_monitor.py` で模擬確認できます。公開経路だけを503にし、3回連続失敗と復旧時の通知を確認します。

## 定期バックアップと復元確認

運用担当者は採用前に、基盤側で既に行っているスナップショットや外部バックアップの有無、保存先、復元権限と通知先を確認し、復元手順を運用記録に残します。初期の目標は障害前1時間以内のデータに戻せること、復旧に要する時間は2時間以内です。初回と定期の復元試験でこの目標を見直します。

1. 本番ホストとは別の障害領域に、通信時と保存時に暗号化する専用のファイルシステムを用意します。承認済みの接続設定で `/mnt/geek-poc-backup` に永続マウントし、その中にバックアップの実行ユーザー（root）だけが読書きできる `yorimichi-db` ディレクトリをモード `0700` で作成します。バックアップがホストから削除される事故に備え、保存先側で履歴またはスナップショットを保持します。
2. 承認済みのリビジョンで `sudo -n bash deploy/install.sh` を実行します。下記の手動実行が成功した後、2つのタイマーを有効化します。バックアップは毎時取得し、検証済みの最新168世代（毎時成功時は約7日分）を保持します。任意で root 専用の `/etc/geek-poc/backup.env` に `BACKUP_KEEP_GENERATIONS=168` と `BACKUP_MAX_AGE_SECONDS=5400` を設定できます。

   ```sh
   sudo -n systemctl start geek-poc-backup.service
   sudo -n systemctl start geek-poc-backup-check.service
   sudo -n systemctl enable --now geek-poc-backup.timer geek-poc-backup-check.timer
   ```

3. 運用監視で `geek-poc-backup.service` と `geek-poc-backup-check.service` の失敗を検知します。後者は15分ごとに保存先を確認し、最新の復元時点が90分より古い場合やバックアップが存在しない場合は失敗します。ホスト障害を検知するため、保存先側からも同じ条件を確認する監視を登録します。通知先と応答担当者を運用記録に残し、検証環境で保存先を外した際に失敗と通知を確認します。途中で失敗したダンプは世代として公開されません。

   ```sh
   sudo -n systemctl list-timers 'geek-poc-backup*'
   sudo -n journalctl -u geek-poc-backup.service -u geek-poc-backup-check.service -n 50 --no-pager
   ```

有効化時と以後毎月、運用担当者が専用のテストアカウントでデプロイ後の確認用投稿を作ります。投稿本文には、その日のUTC日付を使った `backup-drill-YYYYMMDD` だけを記載します。次の定期取得後に、バックアップの復号・参照権限を持つ隔離ホストへ対象世代を取り出し、以下の操作を行います。

```sh
bash deploy/restore-check.sh /path/to/geek-poc-db-20270115T090000Z.sql.gz backup_test backup-drill-20270115
```

スクリプトはネットワーク未接続の使い捨てMariaDBを起動し、ダンプを取り込んでスキーマとテストアカウントの投稿を照合します。試験の対象世代、結果、取り出しから確認完了までの時間を記録し、隔離ホストに取り出したダンプを運用手順に従って消去します。稼働中のDBへの上書きはこの手順に含まれません。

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
