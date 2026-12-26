# Google Maps Platform を設定する

iOS と Android は `react-native-maps` から Google Maps SDK を使います。Web ではログイン済みの利用者に API が署名付きの Maps Static API URL を発行し、ブラウザーが Google から地図画像を読み込みます。地図の設定がない環境でも、スポット一覧と Google Maps で経路を開く操作を使えます。

アプリ専用の Google Cloud プロジェクトを用意し、Cloud Billing を有効にします。SDK の基本地図を利用する場合も請求先の設定が必要です。iOS、Android、Web には個別の API キーを作り、API とアプリの両方を制限します。 [料金の概要](https://developers.google.com/maps/billing-and-pricing/overview) [API キーを保護する方法](https://developers.google.com/maps/api-security-best-practices)

## iOS で地図を表示する

1. アプリ専用のプロジェクト ID を指定します。次のコマンドで SDK とキー管理 API を有効にし、バンドル ID を制限したキーを作成します。

   ```sh
   GEEK_MAPS_PROJECT_ID='your-maps-project-id'

   gcloud billing projects describe "$GEEK_MAPS_PROJECT_ID" \
     --format='value(billingEnabled)'

   gcloud services enable apikeys.googleapis.com maps-ios-backend.googleapis.com \
     --project="$GEEK_MAPS_PROJECT_ID"

   gcloud services api-keys create \
     --project="$GEEK_MAPS_PROJECT_ID" \
     --key-id=geek-poc-ios-maps \
     --display-name='Geek PoC iOS Maps SDK' \
     --api-target=service=maps-ios-backend.googleapis.com \
     --allowed-bundle-ids=com.asari194617.geekpoc \
     --format='value(name)'
   ```

2. Google Cloud コンソールの [キーと認証情報](https://console.cloud.google.com/google/maps-apis/credentials) でキーを確認し、Expo の TestFlight 用ビルドプロファイルが参照する EAS 環境に `GOOGLE_MAPS_IOS_API_KEY` を Sensitive で登録します。ローカルでネイティブ開発ビルドを使う場合は、この値をビルド時の環境変数に設定します。API キーはネイティブバイナリに組み込まれるため、バンドル ID と API の制限を維持します。
3. TestFlight 用のバイナリをビルドし直します。iPhone で地図を開き、地図タイル、Google のクレジット表記、スポットのピン、ピンから詳細を開く操作を確認します。

[Maps SDK for iOS の設定](https://developers.google.com/maps/documentation/ios-sdk/get-api-key) [EAS の環境変数](https://docs.expo.dev/eas/environment-variables/) [Expo の Maps 設定](https://docs.expo.dev/versions/latest/sdk/map-view/)

## Android で地図を表示する

1. アプリを署名した証明書の SHA-1 を確認します。開発用 APK と配信用 APK で証明書が異なるときは、それぞれに対応するキーを用意します。Play App Signing を利用する場合は、端末に配信されるアプリの署名証明書を参照します。
2. Maps SDK for Android を有効にし、`com.asari194617.geekpoc` と対象の SHA-1 で制限したキーを作成します。

   ```sh
   GEEK_MAPS_ANDROID_SHA1='your-signing-certificate-sha1'

   gcloud services enable apikeys.googleapis.com maps-android-backend.googleapis.com \
     --project="$GEEK_MAPS_PROJECT_ID"

   gcloud services api-keys create \
     --project="$GEEK_MAPS_PROJECT_ID" \
     --key-id=geek-poc-android-maps \
     --display-name='Geek PoC Android Maps SDK' \
     --api-target=service=maps-android-backend.googleapis.com \
     --allowed-application="package_name=com.asari194617.geekpoc,sha1_fingerprint=$GEEK_MAPS_ANDROID_SHA1" \
     --format='value(name)'
   ```

3. ビルド環境に `GOOGLE_MAPS_ANDROID_API_KEY` を設定してネイティブアプリを再ビルドし、地図が表示されるか確認します。

[Maps SDK for Android の設定](https://developers.google.com/maps/documentation/android-sdk/get-api-key) [アプリ署名の確認](https://developer.android.com/studio/publish/app-signing)

## Web で静的地図を表示する

1. Google Cloud コンソールで同じアプリ専用プロジェクトの Maps Static API を有効にします。Web 専用の新しい API キーを作成し、許可する API を Maps Static API に絞ります。アプリケーション制限には、Web アプリを配信するオリジンを指定します。ローカルの確認に使うキーでは、実際の開発用オリジンを指定します。開発用のキーと公開用のキーを分けます。
2. [キーと認証情報](https://console.cloud.google.com/google/maps-apis/credentials) でプロジェクトの URL 署名シークレットを確認します。[Google Maps Platform の割り当て](https://console.cloud.google.com/google/maps-apis/quotas) で Maps Static API を選び、署名なしリクエストを 0 に制限し、テスター数に応じた低い上限を設定します。
3. サーバーの環境変数 `GOOGLE_MAPS_API_KEY` に Web 用 API キーを、`GOOGLE_MAPS_URL_SIGNING_SECRET` に署名シークレットを登録します。署名シークレットは FastAPI の実行環境で管理します。設定変更後は API コンテナを再作成します。
4. Web アプリにログインしてスポットを選び、`GET /v1/maps/static?spot_id=<id>&dark=false` が返す `{ "url": "…" }` をブラウザーから直接読み込めることを確認します。Google のクレジット表記を含む地図を表示します。ログや画面共有に URL 全体を出さず、検証結果には表示できたかどうかを記録します。

Web アプリが API と別のオリジンにある場合は、API の CORS にも Web アプリのオリジンを追加します。 [Maps Static API に署名する方法](https://developers.google.com/maps/documentation/maps-static/digital-signature) [Google が地図を直接配信する方法](https://developers.google.com/maps/faq)
