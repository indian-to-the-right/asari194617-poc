# スポット新着一覧の実行計画

MariaDB 11.8.10 のローカル検証用DBで、ログインなし・絞り込みなしの `GET /v1/spots?limit=16` に相当するクエリを比較しました。スポットは1万件、投稿は0件です。偶数IDと奇数IDにそれぞれ同じ作成日時を設定し、偶数IDを1日新しくしました。

| Alembic リビジョン | spots のアクセス方式 | EXPLAIN の推定行数 | 実際に読んだ行数 | filesort |
| --- | --- | ---: | ---: | --- |
| `0002` | ALL | 9,780 | 10,000 | あり |
| `0003_spot_order_index` | index（`ix_spots_created_at_id`） | 16 | 16 | なし |

両方とも先頭16件はID 10,000から9,970までの偶数を降順に返しました。クエリ実行時間は各3回の中央値で3.33 msから0.18 msになりました。時間は検証環境の参考値です。キーワード検索や保存済み条件を加えた場合には、別の実行計画になることがあります。

## 再確認するには

テスト用データを用意した検証環境で、各リビジョンの適用後に `ANALYZE TABLE spots` を実行します。次のクエリの先頭に `EXPLAIN` と `ANALYZE FORMAT=JSON` をそれぞれ付けて比較します。

```sql
SELECT spots.*, FALSE AS saved,
       (SELECT COUNT(posts.id) FROM posts WHERE posts.spot_id = spots.id) AS post_count
FROM spots
ORDER BY spots.created_at DESC, spots.id DESC
LIMIT 16;
```

推定行数は表形式の `EXPLAIN` の `rows`、実測行数はJSON内で `table_name` が `spots` のオブジェクトの `r_rows` です。ソートがある場合、外側の `read_sorted_file.r_rows` はソート後に返す件数なので、走査量は `filesort.table.r_rows` を確認します。
