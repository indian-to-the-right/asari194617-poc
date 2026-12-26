# 機能とデータを確認する

## アプリを試す

- スポット名や地名で探し、景色、カフェ、休憩、温泉で絞り込みます。詳細では駐車に関する案内と、そのスポットの投稿を読めます。
- 地図からスポットを選べます。iOS と Android は Google Maps SDK を使います。地図を表示できない場合にも、一覧と外部の経路検索を使えます。
- ログインすると、スポットを保存し、投稿を書き、いいねや通報ができます。自分の投稿は削除できます。
- システムのライト／ダーク設定に従います。対応する iOS ではタブバーと一部の操作面に Liquid Glass を使います。

サウナイキタイが提供する場所検索と利用者の体験投稿を参考に、寄り道先の情報とライダーの投稿をつなぎました。 [サウナイキタイのホーム画面について](https://sauna-ikitai.com/news/app-home-renewal-2025)

## API とデータの流れ

Expo アプリが HTTPS で FastAPI の `/v1` にアクセスし、FastAPI が SQLAlchemy 経由で MariaDB を読み書きします。Alembic がスキーマ変更を適用し、MariaDB のデータは Docker の永続ボリュームに保存します。

| 操作 | API |
| --- | --- |
| 認証と退会 | `POST /v1/auth/register`、`POST /v1/auth/login`、`POST /v1/auth/logout`、`GET /v1/me`、`DELETE /v1/me` |
| スポットの検索と詳細 | `GET /v1/spots`、`GET /v1/spots/{id}` |
| 保存と解除 | `PUT /v1/spots/{id}/favorite`、`DELETE /v1/spots/{id}/favorite` |
| 投稿と削除 | `GET /v1/posts`、`POST /v1/posts`、`DELETE /v1/posts/{id}` |
| いいねと通報 | `PUT /v1/posts/{id}/like`、`DELETE /v1/posts/{id}/like`、`POST /v1/posts/{id}/report` |
| Web の地図画像 URL | `GET /v1/maps/static` |
| ヘルスチェック | `GET /livez`、`GET /healthz` |

登録時にユーザー名、表示名、パスワードを受け付けます。本番の登録には招待コードを使い、スポットと投稿はログインせずに読めます。位置情報の権限は要求しません。ログイン中のトークンは iOS と Android では OS の安全なストレージ、Web では開いているページのメモリに保持します。退会時はアカウント、セッション、作成した投稿、保存、いいね、通報を削除します。

## デモデータを確認する

初回のデプロイで新潟県のスポット5件とサンプル投稿6件を作ります。スポット名と地図のピンは実在の場所を案内します。カテゴリ写真には生成した参考画像を使います。最新の営業情報と二輪車で利用できる駐車場所は、現地または施設の案内をご確認ください。

参照先は、[角田浜](https://www.nvcb.or.jp/spot/detail_1223.html)、[道の駅 SORAIRO 国上](https://niigata-kankou.or.jp/spot/detail_9931.html)、[ツバメコーヒー](https://tsubame-kankou.jp/eat/)、[じょんのび館](https://www.nvcb.or.jp/spot/detail_10147.html)、[八方台いこいの森](https://www.city.nagaoka.niigata.jp/shisetsu/sports/happoudai.html)です。
