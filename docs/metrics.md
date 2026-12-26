# 日別の利用状況を確認する

保存やいいねの操作が、画面の変更前後でどう変わったかを比較します。集計は日本時間（JST、UTC+9）の午前0時で区切ります。閲覧権限のある担当者がDBに読み取り専用で接続し、次のSQLを実行します。集計結果を取得する公開APIはありません。

```sql
SELECT day, metric, total
FROM daily_metrics
ORDER BY day DESC, metric;
```

## スポットの保存と投稿へのいいね

| 指標 | 確定した操作 |
| --- | --- |
| `favorite_added` | 未保存のスポットを保存 |
| `favorite_removed` | 保存済みのスポットを解除 |
| `like_added` | いいねしていない投稿にいいね |
| `like_removed` | いいね済みの投稿からいいねを解除 |

状態が変わり、DBのコミットが成功した時点で1回と数えます。解除して再度保存すると、保存回数は合計2回です。同じ状態への再送、失敗、ロールバック、退会や投稿削除に伴う一括削除は集計しません。現在の保存数や人数とは区別してください。

## データの扱い

- 保存するのは日付、指標名、その日の合計だけです。利用者・端末・スポット・投稿のIDや本文、位置情報、検索語は含みません。
- 当日を含む直近90日分を保持し、期間を過ぎた行は次の集計更新時に削除します。個別の行動履歴は保存しません。
- 操作完了後に別のトランザクションで加算します。集計障害やプロセス停止で数え漏れがあり得ます。行のない指標は記録が0件です。施策比較では集計開始前や障害中の期間を除外してください。

## スポット詳細から「経路を開く」まで

ボタンの見つけやすさと外部地図への引き渡しの問題を分けて調べます。経路の案内開始や現地への到着は測定しません。

| 指標 | 数えるタイミング |
| --- | --- |
| `detail_view` | スポット詳細の取得に成功し、内容が表示されたとき。再描画では増えず、画面を開き直すと再度数える |
| `directions_first` | その表示中に初めて「経路を開く」を押したとき |
| `directions_repeat` | 同じ表示中に2回目以降のボタンを押すたび |
| `directions_success` | 地図リンクを開く呼び出しが成功したとき |
| `directions_failure` | 地図リンクを開く呼び出しが失敗したとき |

次のSQLで初回押下率と引き渡し失敗率を百分率で確認します。分母が0なら結果は `NULL` です。

```sql
WITH directions AS (
  SELECT day,
         SUM(CASE WHEN metric = 'detail_view' THEN total ELSE 0 END) AS views,
         SUM(CASE WHEN metric = 'directions_first' THEN total ELSE 0 END) AS first_presses,
         SUM(CASE WHEN metric IN ('directions_first', 'directions_repeat') THEN total ELSE 0 END) AS attempts,
         SUM(CASE WHEN metric = 'directions_failure' THEN total ELSE 0 END) AS failures
  FROM daily_metrics
  WHERE metric IN ('detail_view', 'directions_first', 'directions_repeat', 'directions_success', 'directions_failure')
  GROUP BY day
)
SELECT day, views, first_presses, attempts, failures,
       ROUND(100.0 * first_presses / NULLIF(views, 0), 2) AS first_press_pct,
       ROUND(100.0 * failures / NULLIF(attempts, 0), 2) AS failure_pct
FROM directions ORDER BY day DESC;
```

- 送信するJSONは `{"event":"detail_view"}` のように上記5種類の名前だけです。認証トークン、URL、座標、検索語や各種IDを分析に使いません。保存期間は同じく当日を含む90日間で、期限後の次回集計更新時に削除します。
- 通信や集計の完了を待たずに地図を開きます。端末保存や再送はしません。各イベントのサーバー受信日で集計するため、日付をまたぐ操作、通信障害、バックグラウンド移行で件数がずれることがあります。匿名の自己申告による参考値として利用してください。
- 本番のnginxには `deploy/nginx/geek-poc.conf` の専用設定を反映します。このパスのアクセスログを無効化し、送信元ごとに毎秒2件、短時間の超過は10件まで許可します。超過分はHTTP 429で破棄します。
