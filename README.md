# よりみちライド

ツーリング中に立ち寄る場所を探し、走った人の投稿を読んだり、自分の記録を残したりできます。初期データでは新潟県のスポットを表示します。

## ローカルで起動する

Docker Compose v2.24.4 以降、Node.js 24、npm を用意します。リポジトリのルートで FastAPI と MariaDB を起動すると、マイグレーションを適用し、サンプルデータと開発用のメール受信箱を用意します。

```sh
cp .env.example .env
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8000/healthz
```

次に Expo Web を起動します。iPhoneでの確認は確認用チャットに依頼します。

```sh
cd mobile
cp .env.example .env
npm ci
npm run web
```

ブラウザーでアプリを開き、送信したログインリンクを Mailpit の受信箱で開きます。表示名とユーザー名を入力するとアカウントを作れます。 [アプリ](http://localhost:8081)・[Mailpit](http://127.0.0.1:8025)・[OpenAPI](http://localhost:8000/docs)

## 変更を確認する

```sh
cd api
uv sync --locked
uv run ruff check .
uv run ruff format --check .
uv run pytest --cov=app
```

```sh
cd mobile
npm run lint
npm run format:check
npm run typecheck
npm run test:coverage
```

Vitest は `mobile/src` の `.test.ts` と `.test.tsx` を実行します。カバレッジの集計対象は [Vitest の設定](mobile/vitest.config.mts) に記載しています。

作業用のブランチと worktree で実装とテストを行い、`git commit -S` で GPG 署名します。iPhoneでの確認はコミットSHA、ネイティブ構成の変更点、操作手順と期待結果を添えて確認用チャットへ1件依頼します。PR 上で `api`、`mobile`、`mariadb` の3つが通ったことを確認してからマージします。CI は API とモバイルの対象モジュールに80%のカバレッジを要求します。マージ後は、`main` のCIが通ったコミットを本番ホストが取得して配信します。

## 関連ドキュメント

- [機能、API、データの取り扱い](docs/product.md)
- [コンポーネントと配色](docs/design-system.md)
- [Google Maps を設定する](docs/maps.md)
- [施設の実際の写真を設定する](docs/place-photos.md)
- [メール認証を運用する](docs/auth-operations.md)
- [iOSの関連ドメインを確認する](docs/apple-association.md)
- [本番を運用する](docs/operations.md)
- [DNS と TLS を管理する](docs/cloudflare.md)
- [TestFlight に配信する](docs/testflight.md)
