# TestFlightで配布する

「よりみちライド」のiOSバンドルIDは `com.asari194617.geekpoc` です。配布には、App Store Connectの内部テスターグループを使います。

## 本番 API との互換性を確認する

配布対象のコミットが必要とする機能は [mobile/api-requirements.json](../mobile/api-requirements.json) に宣言します。API が互換性を維持する機能は `GET /v1/capabilities` が返します。必須機能を追加するときはアプリ側の宣言と API の応答を更新します。互換性のない変更では機能名のバージョンを上げ、旧版への対応が続く間だけ旧名も返します。

TestFlight は対象 SHA の宣言を読み、稼働中の API がすべての必須機能に対応しているか、`/healthz` と iOS の関連ドメイン設定が正常かを確認します。互換性のある後続版でも配布できます。15秒間隔で最大25回確認しても条件を満たせなければ、理由を表示してアップロード前に停止します。機能の宣言がない過去のコミットも停止対象です。API の更新や設定反映を確認してから再実行してください。

この検査ではメールを送信せず、外部サービスの実際の動作までは確認しません。[メール認証の確認手順](auth-operations.md) も参照してください。

## 初回だけ設定する

1. 登録済みの明示的なApp ID `com.asari194617.geekpoc` と、App Store ConnectのiOSアプリ「よりみちライド」（Apple ID `6852307314`）を使います。App IDでAssociated Domainsを有効にします。 [App Store Connectのアプリ情報](https://appstoreconnect.apple.com/apps/6852307314/distribution)
2. チームでAPIをまだ利用できない場合は、Account HolderがApp Store Connectでアクセスを申請します。利用可能になったら、App Manager権限のチームAPIキーをビルドのアップロードと内部グループへの割り当てに使います。Issuer ID、Key ID、ダウンロードした `.p8` をGitHubの `testflight` 環境に登録します。環境で許可するブランチは `main` に限ります。 [APIアクセスの申請](https://appstoreconnect.apple.com/access/integrations/api)・[AppleのAPIキーの手順](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api)
3. Apple Distribution証明書と、Associated Domainsを有効にした `com.asari194617.geekpoc` 用のApp Storeプロファイルを用意します。証明書の秘密鍵をパスワード付き `.p12` に書き出し、プロファイルと合わせて同じGitHub環境に登録します。証明書の更新時は、新しい証明書を選んでプロファイルも更新します。 [AppleのApp Storeプロファイル作成手順](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile)・[GitHubランナーでの署名設定](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications)
4. iOSバンドルIDとMaps SDK for iOSに制限したGoogle Mapsのキーを、同じGitHub環境に登録します。APIの既定値は `https://api.geek-poc.asari194617.com` です。
5. App Store Connectの「TestFlight」で、既存の「よりみちライド内部テスト」を開き、ブラウザーのアドレスに表示されるグループIDを控えます。 [Appleのビルド割り当て手順](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-testers-to-builds/)

| GitHubでの種類 | 名前 | 設定する値 |
| --- | --- | --- |
| 環境変数 | `ASC_API_KEY_ID` | App Store ConnectのKey ID |
| 環境変数 | `ASC_ISSUER_ID` | App Store ConnectのIssuer ID |
| 環境変数 | `ASC_APP_ID` | App Store ConnectのApple ID `6852307314` |
| 環境変数 | `ASC_BETA_GROUP_ID` | 「よりみちライド内部テスト」のグループID |
| 環境シークレット | `ASC_API_KEY` | `.p8` のファイル全体 |
| 環境シークレット | `IOS_DISTRIBUTION_P12` | 配布証明書と秘密鍵を含む `.p12` をBase64で表した値 |
| 環境シークレット | `IOS_DISTRIBUTION_P12_PASSWORD` | `.p12` の書き出しパスワード |
| 環境シークレット | `IOS_APP_STORE_PROFILE` | App Store用の `.mobileprovision` をBase64で表した値 |
| 環境シークレット | `GOOGLE_MAPS_IOS_API_KEY` | バンドルIDとMaps SDK for iOSに制限したキー |

## ビルドを送る

認証方式を切り替える場合は、[既存テスターへの事前案内と復旧手順](auth-operations.md#パスワード版から移行する)を確認します。旧版の利用者にも招待時の連絡経路で知らせてください。

1. `main` にマージした配布対象コミットにタグを付け、GitHubのReleasesから公開します。プレリリースの公開でも `TestFlight` が起動します。 [GitHubのReleaseイベント](https://docs.github.com/ja/actions/reference/workflows-and-actions/events-that-trigger-workflows#release)
2. 公開イベントを受けたジョブが `main` 上の配布処理を起動します。配布処理は公開済みタグとコミットを照合し、そのコミットを対象に `main` のCIで `api`、`mobile`、`mariadb` が成功したことを確認します。本番APIの稼働とiOSの関連ドメイン設定も確認します。手動で配布するときは、Actionsの `TestFlight` で `main` を選び、入力欄を空のまま `Run workflow` を押します。
3. GitHubの `xcode-27` ランナーで、XcodeとiPhoneOS SDKが27以上であることを確認してから、Expo PrebuildとCocoaPodsを実行します。一時キーチェーンの配布証明書と登録したプロファイルで署名し、アーカイブの `Info.plist` と実行ファイルの両方でiOS 27以降のSDKを確認します。ワークフローの実行番号と再実行回数からビルド番号を付け、内部テスト専用としてApp Store Connectにアップロードします。 [GitHubのXcode 27ランナー](https://blog.github.com/changelog/2026-10-15-xcode-27-runner-image-generally-available/)
4. ワークフローはAppleの処理を最大20分待ち、同じアプリのバージョンとビルド番号を照合して、指定した内部グループに追加します。Appleの処理に時間がかかってワークフローが終了した場合は、App Store Connectから同じビルドをそのグループに追加できます。 [Appleのビルド割り当てAPI](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-betagroups-_id_-relationships-builds)

## iPhoneで確認する

開発側で型とテストを確認し、署名付きコミットのSHA、ネイティブ依存・設定の変更点、操作手順と期待結果を確認用チャットに送ります。確認担当は、ネイティブ依存や設定が変わった場合に対象コミットで新しいビルドを作り、iPhoneで動作を確認します。iOS 26以降ではライトとダークを切り替えてナビゲーションのLiquid Glassを確認します。メールリンクとパスキーの設定は [iOSの関連ドメインの確認手順](apple-association.md) を参照します。

初回登録を確認する場合は、本人が受信できるテスト用アドレスにリンクを送り、iPhoneで開きます。プロフィールを入力して登録したら、アカウント画面でパスキーを追加します。ログアウト後、メールのリンクとパスキーでそれぞれ同じアカウントに戻れることを確認します。

## Xcodeからアップロードする

Xcode 27以降を選び、`xcrun --sdk iphoneos --show-sdk-version` でiOS 27以降のSDKが使われることを確認します。 [Appleの提出要件](https://developer.apple.com/app-store/submitting/)

手動で配布する場合は、CIを通過した `main` をMacでチェックアウトします。XcodeのSettings → Apple Accountsで、対象チームのApple Accountにサインインします。`mobile/` で `GOOGLE_MAPS_IOS_API_KEY` を環境変数に設定し、`npm ci` と `npx expo prebuild --platform ios` を実行します。`ios/` に生成された `.xcworkspace` を開き、Signing & Capabilitiesで対象チームとバンドルIDを確認します。Generalで最新の配布済み番号より大きいビルド番号を設定し、Product → Archiveでアーカイブします。Organizerの「Distribute App」で「TestFlight Internal Only」を選びます。Appleの処理後にApp Store Connectを開き、ビルドを「よりみちライド内部テスト」に追加します。 [AppleのXcode配布手順](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)
