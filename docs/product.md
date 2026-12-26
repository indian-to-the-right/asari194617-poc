# 機能とデータを確認する

## アプリを試す

- 初めて開くと、よく使うルートの登録とアカウント作成を案内します。どちらも後から設定できます。次回からはタイムラインを開きます。
- タイムラインの上で投稿一覧と投稿地図を切り替えます。一覧の先頭で下に引くと新着を取得し、下に読み進めると以前の投稿を取得します。
- 寄り道先を地名やスポット名で探し、景色、カフェ、休憩、温泉で絞り込みます。検索欄を開くと端末に保存した履歴と、新潟の候補から集計した検索語が表示されます。
- スポットでは駐車の案内、その場所の投稿、取得できる場合に限りGoogle Mapsが提供する写真を確認できます。写真は全体を見られるよう枠の中に収め、提供元情報を表示します。
- よく使うルートは出発地と目的地を指定して保存できます。保存したルートはホームまたはアカウント画面から開けます。
- メールのリンクでアカウントを作成し、ログインできます。確認済みのメールを持つ利用者は、対応するiPhoneでパスキーを追加できます。ログイン後はスポットの保存、投稿、いいね、通報ができます。
- 端末のライト・ダーク設定に従います。対応するiOSでは、タブバーと一部の操作面にLiquid Glassを使います。

サウナイキタイの公開画面を確認し、投稿から場所の詳細へ移る動線と、場所の情報・関連投稿を読める構成を参考にしています。検索履歴については公式アプリの説明も参照しました。[サウナイキタイ](https://sauna-ikitai.com/)・[サ活一覧](https://sauna-ikitai.com/posts/)・[検索履歴の更新案内](https://sauna-ikitai.com/news/app-update-search-history)

## APIとデータの流れ

ExpoアプリがFastAPIにアクセスし、FastAPIがSQLAlchemy経由でMariaDBを読み書きします。Alembicがスキーマを管理します。

| 操作 | API |
| --- | --- |
| メール認証と登録 | `POST /v1/auth/email/request`、`POST /v1/auth/email/verify`、`POST /v1/auth/register` |
| 既存アカウントにメールを連携する | `POST /v1/auth/email/link` |
| iOSでパスキーを登録・利用する | `/v1/auth/passkeys` 配下 |
| セッションとアカウントを管理する | `POST /v1/auth/logout`、`POST /v1/auth/logout-others`、`GET /v1/me`、`DELETE /v1/me` |
| スポットを探す | `GET /v1/spots`、`GET /v1/spots/{id}` |
| 検索語を確認する | `GET /v1/spots/search-suggestions`、`POST /v1/spots/search-events` |
| 施設の写真を取得する | `GET /v1/spot-photos/{id}` |
| スポットを保存・解除する | `PUT /v1/spots/{id}/favorite`、`DELETE /v1/spots/{id}/favorite` |
| 投稿を表示・管理する | `GET /v1/posts`、`POST /v1/posts`、`DELETE /v1/posts/{id}` |
| いいねと通報を扱う | `PUT /v1/posts/{id}/like`、`DELETE /v1/posts/{id}/like`、`POST /v1/posts/{id}/report` |

アカウントのメールアドレスは公開しません。投稿とスポットはログインせずに読めます。地図には投稿者が選んだ公開スポットだけを載せ、端末の位置情報は要求しません。ログイン用トークンはiOSとAndroidではOSの安全なストレージ、Webでは開いたページのメモリに保持します。退会すると、アカウント、セッション、パスキー、作成した投稿、保存、いいね、通報を削除します。

移行は既存の投稿、保存、セッションを保持します。メール未連携の既存アカウントでは、ログイン済みのiPhoneでメールを連携します。既存セッションも確認済みメールもないアカウントは、自動で本人を確認できないため運用者が別途確認します。

ルートと検索履歴は端末に保存します。ルートの出発地と目的地は、Google Mapsで経路を開く際にだけGoogleへ渡します。検索回数は用意済みの候補と一致する語だけを集計します。

保存といいねの追加・解除は、日別の合計のみを集計します。[指標の定義と保持期間](metrics.md)を参照してください。

## スポット一覧のページ送り

`GET /v1/spots` は新着順の配列を返します。初回は `limit` と検索条件を指定し、続きは前ページ末尾の `created_at` を文字列のまま `before_created_at` に、`id` を `before_id` に指定します。検索・保存条件を維持し、結果が `limit` 未満なら終了します。検索条件やアカウントを変更した場合は先頭から読み込みます。

APIを先に更新してから、カーソル対応のアプリを配信してください。旧アプリ用の `offset`（0〜10,000）と配列形式は維持します。1万件より先に読み進むにはアプリを更新してください。カーソルと正の `offset` の併用や、カーソルの片方だけの指定は422です。

## デモデータを確認する

新潟県の寄り道スポット5件、サンプル投稿6件、検索候補7件を追加します。スポット名と地図のピンは実在の場所を案内します。写真を取得するには、そのスポットに確認済みのGoogle Place IDを設定します。最新の営業情報と二輪車の駐車場所は現地の案内をご確認ください。

参照先は、[角田浜](https://www.nvcb.or.jp/spot/detail_1223.html)、[道の駅 SORAIRO 国上](https://niigata-kankou.or.jp/spot/detail_9931.html)、[ツバメコーヒー](https://tsubame-kankou.jp/eat/)、[じょんのび館](https://www.nvcb.or.jp/spot/detail_10147.html)、[八方台いこいの森](https://www.city.nagaoka.niigata.jp/shisetsu/sports/happoudai.html)です。
