# TestFlightで配布する

「よりみちライド」のiOSバンドルIDは `com.asari194617.geekpoc` です。配布には、App Store Connectの内部テスターグループを使います。

## 初回だけ設定する

1. 登録済みの明示的なApp ID `com.asari194617.geekpoc` と、App Store ConnectのiOSアプリ「よりみちライド」（Apple ID `6852307314`）を使います。 [App Store Connectのアプリ情報](https://appstoreconnect.apple.com/apps/6852307314/distribution)
2. Expoで `yorimichi-ride` のプロジェクトを作成し、プロジェクトIDを控えます。ローカルでNode.js 24を使い、`mobile/` で `EXPO_PROJECT_ID` を設定してから、`npx eas-cli@28.5.0 login` と `npx eas-cli@28.5.0 credentials --platform ios` を実行します。配布用証明書、プロビジョニングプロファイル、提出用のApp Store Connect APIキーをExpoプロジェクトに紐付けます。 [Expoの署名権限](https://docs.expo.dev/app-signing/apple-developer-program-roles-and-permissions/)・[Expo Submitの設定](https://docs.expo.dev/submit/ios/)
3. Expoの `production` 環境に、`EXPO_PROJECT_ID` と、iOSバンドルIDに制限した `GOOGLE_MAPS_IOS_API_KEY` を設定します。Expoの設定を解決する時点でキーを参照できるよう、Mapsキーの可視性は `sensitive` に設定します。APIの既定値は `https://api.geek-poc.asari194617.com` です。 [Expoの環境変数](https://docs.expo.dev/eas/environment-variables/)
4. GitHubの `testflight` 環境で、デプロイできるブランチを `main` に制限します。先にXcodeから配布したことがある場合は、EASのiOSリモートビルド番号をApp Store Connectに登録済みの最新番号と揃えます。 [EASのビルド番号の管理](https://docs.expo.dev/build-reference/app-versions/)
5. App Store Connectの「TestFlight」で、配布する内部テスターグループの自動配布を有効にします。 [Appleの内部テスター向け手順](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers)

| GitHubでの種類 | 名前 | 設定する値 |
| --- | --- | --- |
| 環境変数 | `EXPO_PROJECT_ID` | ExpoのプロジェクトID |
| 環境変数 | `EXPO_OWNER` | Expoのプロジェクト所有者。既定のアカウントで解決できる場合は省略できます |
| 環境変数 | `ASC_APP_ID` | `6852307314` |
| 環境シークレット | `EXPO_TOKEN` | 対象プロジェクトのビルドと提出に使うExpoアクセストークン |

## ビルドを送る

1. `main` にマージした配布対象コミットにタグを付け、GitHubのReleasesから公開します。プレリリースの公開でも `TestFlight` が起動します。 [GitHubのReleaseイベント](https://docs.github.com/ja/actions/reference/workflows-and-actions/events-that-trigger-workflows#release)
2. 公開イベントを受けたジョブが `main` 上の配布処理を起動します。配布処理は公開済みタグとコミットを照合し、そのコミットを対象に `main` のCIで `api`、`mobile`、`mariadb` が成功したことを確認します。本番APIの稼働とiOSの関連ドメイン設定も確認します。手動で配布するときは、Actionsの `TestFlight` で `main` を選び、入力欄を空のまま `Run workflow` を押します。
3. EASは確認済みのコミットをビルドし、ビルド番号を増やしてApp Store Connectにアップロードします。Appleの処理が終わると、自動配布を設定した内部テスターグループに届きます。App Store Connectの「TestFlight」でビルド番号と配布先を照合できます。

## iPhoneで確認する

開発側で型とテストを確認し、署名付きコミットのSHA、ネイティブ依存・設定の変更点、操作手順と期待結果を確認用チャットに送ります。確認担当は、ネイティブ依存や設定が変わった場合に対象コミットで新しいビルドを作り、iPhoneで動作を確認します。iOS 26以降ではライトとダークを切り替えてナビゲーションのLiquid Glassを確認します。メールリンクとパスキーの設定は [iOSの関連ドメインの確認手順](apple-association.md) を参照します。

## Xcodeからアップロードする

Expo Servicesを利用できない場合は、CIを通過した `main` をMacでチェックアウトします。XcodeのSettings → Apple Accountsで、対象チームのApple Accountにサインインします。`mobile/` で `GOOGLE_MAPS_IOS_API_KEY` を環境変数に設定し、`npm ci` と `npx expo prebuild --platform ios` を実行します。`ios/` に生成された `.xcworkspace` を開き、Signing & Capabilitiesで対象チームとバンドルIDを確認します。Generalで未使用のビルド番号を設定し、Product → Archiveでアーカイブします。Organizerの「Distribute App」で「TestFlight Internal Only」を選びます。Appleの処理後は上記と同じ手順で配布します。 [AppleのXcode配布手順](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)
