# よりみちライド

ツーリング中に立ち寄る場所を探し、走った人の投稿を読んだり、自分の記録を残したりできます。初期データでは新潟県のスポットを表示します。

## ローカルで起動する

Docker Compose v2.24.4 以降、Node.js 24、npm を用意します。リポジトリのルートで FastAPI と MariaDB を起動すると、マイグレーションを適用してサンプルデータを追加します。

```sh
cp .env.example .env
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8000/healthz
```

次に Expo を起動します。iOS シミュレーターでは `npm run ios` を実行できます。実機からつなぐときは、開発用の `API_BIND` と `EXPO_PUBLIC_API_URL` を開発機の LAN アドレスに合わせます。

```sh
cd mobile
cp .env.example .env
npm ci
npm run web
```

Web は [localhost:8081](http://localhost:8081)、OpenAPI は [localhost:8000/docs](http://localhost:8000/docs) で確認できます。ローカルの初期設定では、画面から招待コードなしでアカウントを作れます。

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

作業用のブランチと worktree を作り、`git commit -S` で GPG 署名します。PR 上で `api`、`mobile`、`mariadb` の3つが通ったことを確認してからマージします。CI は API とモバイルの対象モジュールに80%のカバレッジを要求します。マージ後は、`main` のCIが通ったコミットを本番ホストが取得して配信します。

## 関連ドキュメント

- [機能、API、データの取り扱い](docs/product.md)
- [コンポーネントと配色](docs/design-system.md)
- [Google Maps を設定する](docs/maps.md)
- [本番を運用する](docs/operations.md)
- [DNS と TLS を管理する](docs/cloudflare.md)
- [TestFlight に配信する](docs/testflight.md)
