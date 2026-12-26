# APIをCloudflareのDNSで公開する

Cloudflareの `asari194617.com` ゾーンに `api.geek-poc.asari194617.com` 専用のレコードを作ります。公開HTTPSは `mirai-sv-codex` の既存nginxが受け付け、FastAPIへ `127.0.0.1:18097` で転送します。MariaDBはComposeの内部ネットワークを使います。

このホスト名はゾーンの2階層下にあります。Cloudflareの完全セットアップにおけるUniversal SSLがカバーする範囲は、ゾーンのルートと1階層目のサブドメインまでです。DNSを管理するレコードのプロキシを無効にし、nginxにLet's Encryptの証明書を設定します。[CloudflareのUniversal SSLの制限](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/)

## 初回公開を行う

1. [APIの運用手順](operations.md) に沿って本番Composeを起動し、ホスト内から `curl --fail http://127.0.0.1:18097/healthz` が成功することを確認します。
2. `deploy/nginx/` の3ファイルを、対象ホスト上の作業用ディレクトリに転送します。そのディレクトリから初回証明書発行用の設定を入れます。

   ```sh
   sudo -n install -d -m 755 /var/www/geek-poc-acme
   sudo -n install -m 644 geek-poc-bootstrap.conf /etc/nginx/sites-available/geek-poc.conf
   sudo -n ln -s /etc/nginx/sites-available/geek-poc.conf /etc/nginx/sites-enabled/geek-poc.conf
   sudo -n nginx -t && sudo -n systemctl reload nginx
   ```

3. Cloudflareの対象ゾーンのDNSレコード一覧で同名のレコードがないことを確認し、Aレコード1件を追加します。名前を `api.geek-poc`、IPv4アドレスを `133.242.49.12`、プロキシステータスを「DNSのみ」にします。Cloudflareの権威DNSと公開DNSの両方でこのアドレスを確認します。

   ```sh
   dig +short A api.geek-poc.asari194617.com @javon.ns.cloudflare.com
   dig +short A api.geek-poc.asari194617.com
   ```

   権限を設定済みの `cf` を使う場合は、次のコマンドの出力で対象ゾーンIDとレコードの各項目を確認してから、`--dry-run` を外して実行します。ゾーンIDは `cf zones list` で取得できます。

   ```sh
   cf dns records create --zone "$GEEK_POC_CLOUDFLARE_ZONE_ID" --body '{
     "type": "A",
     "name": "api.geek-poc.asari194617.com",
     "content": "133.242.49.12",
     "proxied": false,
     "ttl": 300
   }' --dry-run
   ```

4. 対象ホストで証明書を発行し、通常のnginx設定と証明書更新用のフックを入れます。初回発行には既存のCertbotアカウントを使います。

   ```sh
   sudo -n certbot certonly --non-interactive --agree-tos --webroot \
     -w /var/www/geek-poc-acme \
     --cert-name api.geek-poc.asari194617.com \
     -d api.geek-poc.asari194617.com
   sudo -n install -m 644 geek-poc.conf /etc/nginx/sites-available/geek-poc.conf
   sudo -n nginx -t && sudo -n systemctl reload nginx
   sudo -n install -m 755 geek-poc-renew.sh /etc/letsencrypt/renewal-hooks/deploy/geek-poc-renew.sh
   ```

   通常設定の検証に失敗したら、`geek-poc-bootstrap.conf` を `/etc/nginx/sites-available/geek-poc.conf` に戻してから原因を調べます。更新フックはこのホスト名の証明書が更新されたときだけnginxを再読み込みします。[CertbotのWebroot方式と更新フック](https://eff-certbot.readthedocs.io/en/stable/using.html)

5. 公開ネットワークから証明書と動作を確認します。

   ```sh
   curl --fail --silent --show-error https://api.geek-poc.asari194617.com/healthz
   curl --fail --silent --show-error \
     'https://api.geek-poc.asari194617.com/v1/spots?limit=1'
   ```

   自動更新の検証は、対象証明書だけに絞って実行します。

   ```sh
   sudo -n certbot renew --dry-run --cert-name api.geek-poc.asari194617.com
   ```

ログインとアカウント作成のPOSTには、nginxで送信元IPごとのレート制限と、ホスト全体の同時実行枠を設定します。お気に入りやスポットの取得など、その他のAPIは通常どおり転送します。レート制限中のリクエストにはHTTP 429を返します。

## APIを非公開に戻す

Cloudflareで専用のAレコードを削除し、発行時に作成した `/etc/nginx/sites-enabled/geek-poc.conf` リンクを解除します。残ったnginx設定を `sudo -n nginx -t` で確認してから再読み込みします。別途アプリを停止する場合は [APIの運用手順](operations.md) の停止手順を使います。
