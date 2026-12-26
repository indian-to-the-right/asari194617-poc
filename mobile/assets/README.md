# 画像を使います

`icon.png` は iOS と Expo のアプリアイコンとして使います。`adaptive-icon.png` は Android のアダプティブアイコンの前景として、青色の背景 `#194DB6` と組み合わせて使います。`favicon.png` はウェブで使います。

スポットには、設定済みの施設について Google Places から取得できた写真を表示します。写真を取得できない場合は、文章でスポットの情報を表示します。検索一覧では先頭3件までのうち、写真取得に対応するスポットだけ読み込みます。一覧の画像領域は高さを 104〜144 dp、詳細は 196 dp に抑え、縦横比を保って写真全体を表示します。[写真の設定方法](../../docs/place-photos.md)

`../src/features/photos/assets/` に Google Maps の公式帰属ロゴを同梱します。写真の近くにロゴと元の写真へのリンクを配置し、撮影者の情報が提供された場合は同じ枠内に表示します。[Google Maps Platform の表示条件](https://developers.google.com/maps/documentation/places/web-service/policies)
