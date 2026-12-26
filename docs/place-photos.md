# スポットの写真を表示します

スポットの写真には Places API (New) を使います。初期状態では認証情報を設定せず、スポット情報のみを表示します。地図の SDK と静的地図に使うキーは別に管理します。

## 写真の利用を有効にします

1. 対象プロジェクトで Places API (New) を有効にします。請求先と料金を確認して、専用のサーバーキーを発行します。API 制限を Places API (New) に絞り、固定の送信元 IP がある場合はキーの利用元も制限します。キーは FastAPI の `GOOGLE_PLACES_API_KEY` に設定します。アプリに埋め込む環境変数や Git には含めません。
2. DB をマイグレーションし、`python -m app.seed` を実行します。新規 DB では、実在施設と照合した新潟のサンプル5件に Place ID を設定します。既存 DB では初期データの施設情報と完全に一致するレコードが1件だけあり、Place ID が未設定の場合に一度だけ補います。角田浜は新潟市観光ガイドが掲載する角田浜海水浴場、じょんのび館は温泉施設の ID を使います。追加のスポットには実在施設を照合して `spots.google_place_id` を設定します。登録済みの ID を解除する場合は `NULL` に戻します。 [Place ID の検索と取得方法](https://developers.google.com/maps/documentation/places/web-service/place-id) [角田浜海水浴場の公式案内](https://www.nvcb.or.jp/spot/detail_1223.html)
3. `GOOGLE_PLACES_MONTHLY_REQUEST_LIMIT` にこの API が許容する Google への月間リクエスト数を設定します。既定は 40 です。0 または 1 を設定すると写真は無効になります。
4. 写真を表示するスポットを開き、画像に対応する Google Maps のリンクと、提供された撮影者名、プロフィールリンク、アイコンが表示されることを確認します。

## 利用量を制限します

写真取得 1 回につき、Place Details (New) の写真メタデータと Place Photos (New) の画像 URL を取得します。前者は `photos` フィールドのみを指定し、後者は `skipHttpRedirect=true` を指定します。API は Google へ接続する前に UTC 月単位のカウンターを DB 上で 2 増やします。通信エラーや途中で写真が見つからなかった場合も利用枠を戻しません。複数プロセスや再起動をまたいで同じ上限を使います。

既定値の 40 では月に最大 20 回まで写真を取得できます。上限到達後は写真だけを表示しません。アプリ外の Google API 利用量も考慮して、GCP 側の API ごとの割当と請求通知を設定します。請求通知は停止機能を持たないため、この API の上限も併用します。[料金表](https://developers.google.com/maps/billing-and-pricing/pricing)、[Places API の課金単位](https://developers.google.com/maps/billing-and-pricing/sku-details/places)、[Google Cloud の予算通知](https://cloud.google.com/billing/docs/how-to/budgets)

本番の `personal-491908` では専用キーを本番サーバーの送信元 IPv4 と Places API (New) に制限しています。GCP 側の日次上限は Place Details と Place Photos をそれぞれ20件、施設の照合に使う Text Search を12件に設定しています。月額予算と通知の設定は [Google Maps の運用手順](maps.md#現在の予算とクォータを確認する) を参照してください。

## 写真データを扱います

`GET /v1/spot-photos/{id}` は Google が発行した短時間有効な HTTPS 画像 URL、写真への Google Maps リンク、撮影者情報を返します。`max_width` は 400 または 960 です。応答は `Cache-Control: private, no-store` を使います。画像はアプリから Google に直接読み込み、写真データ、写真リソース名、画像 URL をアプリの永続ストレージやサーバーに保存しません。データ設定や写真情報が無い場合は 404、上限到達や Google 側の障害時は 503 を返します。[Place Photos の使い方](https://developers.google.com/maps/documentation/places/web-service/place-photos)、[画像と撮影者の表示条件](https://developers.google.com/maps/documentation/places/web-service/policies)
