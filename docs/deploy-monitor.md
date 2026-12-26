# デプロイの遅延を監視する

[運用手順](operations.md)に沿って `deploy/install.sh` を再実行すると、デプロイサービスの終了時に `deploy-monitor.sh` が動きます。署名確認や CI を待つ間も、最後に取得できた main と稼働中の SHA を比較します。タイマー自体の停止や、初回から main の取得に失敗している状態は別途ホスト側で監視してください。

初めて差分を観測してから既定で30分以上経過すると、次の判定で systemd journal に `deployment_delayed` を一度記録します。未反映のまま次の push があっても起点は変わりません。稼働版が main に追いつくと `deployment_recovered` を一度記録します。状態は `/var/lib/geek-poc/deployment-target` と `deployment-delay` に保存します。

```sh
sudo -n journalctl -u geek-poc-deploy.service -g 'deployment_(delayed|recovered)' --no-pager
```

`target_sha`、`current_sha`（初回は `none`）、`elapsed_seconds` と `reason` を確認します。署名未確認は `signature_unverified`、CI 待ちは `ci_pending`、CI 失敗は `ci_failed`、必須ジョブ不足は `required_checks_missing` です。処理の失敗時は `deployment_failed`、切り替え停止の記録があれば `deployment_quarantined`、その他の待機は `deployment_pending` です。

## 通知先を設定する

必要に応じて root 専用の `/etc/geek-poc/deploy-monitor.env`（0600）を用意します。設定は次回のサービス起動時に読み込まれます。外部への通知が不要ならコマンドを省略します。

```dotenv
DEPLOY_DELAY_SECONDS=1800
DEPLOY_NOTIFY_COMMAND=/usr/local/lib/geek-poc/notify
```

`DEPLOY_DELAY_SECONDS` は正の整数秒です。通知コマンドには運用者が管理する実行ファイルの絶対パスを指定します。コマンドは root 権限で起動し、標準入力に1行の JSON を受け取ります。`event` ごとに処理を分け、受信済みのイベントを再送しても重複しないようにします。通知先の認証情報はコマンド側で管理してください。

通知が受理されたら終了コード0を返します。15秒のタイムアウトまたは失敗時にはサービスが失敗し、同じ状態が続けば次回に再試行します。通知の標準出力と標準エラーは保存しません。外部へ送信せずに動作確認するにはリポジトリのルートで `bash deploy/tests/test-deploy-monitor.sh` を実行します。
