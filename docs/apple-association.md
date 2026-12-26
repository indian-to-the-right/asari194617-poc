# iOSの関連ドメインを確認する

アプリのAssociated Domainsには、Universal Link用の `applinks:api.geek-poc.asari194617.com` とパスキー用の `webcredentials:api.geek-poc.asari194617.com` を設定します。リリースに使うAppleのApp IDとプロビジョニングプロファイルでも、Associated Domainsの権限を有効にします。 [Appleの関連ドメイン設定](https://developer.apple.com/documentation/xcode/supporting-associated-domains)・[Appleのパスキー設定](https://developer.apple.com/documentation/authenticationservices/connecting-to-a-service-with-passkeys)

APIに `APPLE_TEAM_ID` を設定すると、`/.well-known/apple-app-site-association` が `application/json` を返します。App IDには `APPLE_TEAM_ID` とバンドルID `com.asari194617.geekpoc` を使います。値は署名済みアプリの `application-identifier` と照合します。HTTPSでアクセスし、リダイレクトなしで `200` を返すことを確認します。

```sh
curl -fsS -D - https://api.geek-poc.asari194617.com/.well-known/apple-app-site-association
```

公開構成では `EMAIL_LINK_BASE_URL=https://api.geek-poc.asari194617.com` を使います。メールは `/auth/verify#token=…` にリンクします。iOSがアプリを直接開けないときは、ブラウザーに「よりみちライドを開く」が表示されます。リンクを押すと端末内でアプリへトークンを渡し、ブラウザーのアドレスからフラグメントを消します。配信事業者がメールのリンクを書き換えるとアプリで直接開けなくなる場合があるため、認証メールのクリック追跡は無効にします。

MacでAPIだけを確認するには、`api/` で `APPLE_TEAM_ID` を設定して開発サーバーを起動し、同じパスを `http://127.0.0.1:8000` で開きます。`APPLE_TEAM_ID` を設定しない環境では関連ドメイン用のURLが `404` を返します。localhostでJSONとブラウザー用ページを確認でき、iOSの関連付けは有効なHTTPSドメインで確認できます。

Expo Web経由も確認する場合は、`EMAIL_LINK_BASE_URL=http://127.0.0.1:8000`、`EMAIL_WEB_APP_ORIGIN=http://localhost:8081`、`CORS_ORIGINS=http://localhost:8081` を設定します。`mobile/` で `EXPO_PUBLIC_API_URL=http://127.0.0.1:8000 npm run web` を実行し、ログイン画面からリンクを送ります。[Mailpit](http://localhost:8025) でメールを開き、メール内のリンクから「ブラウザーで続ける」を押します。Webの接続先を設定した環境でだけこの選択肢が表示され、クリック後にフラグメントをWebへ引き継ぎます。HTTPを許可する接続先はlocalhostとループバックアドレスです。公開するWebを設定する場合はHTTPSのオリジンを指定します。

iOSでUniversal Linkを確認する場合は、配布ビルドをインストールしてメールからリンクを押します。Appleは関連付けにCDNを使うため、サーバーの反映と端末の取得には時間差があります。手動で確認する場合はメモでリンクを長押しし、アプリで開く選択肢が出るかを確認します。 [AppleのUniversal Link診断手順](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links)
