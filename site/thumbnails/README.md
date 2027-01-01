# 作品紹介用サムネイル

2026-12-03時点の公開作品から4場面を撮影。元URL、撮影時の配置、入力ファイルと画像のSHA-256は`manifest.json`に記録する。カメラや認識成功を模擬せず、舞台の静止画を使用する。地震教材の先頭画像のみ公開タイトル画面を含む。

配信と鮮度検査は`@kubohiroya/turbowarp-kamishibai-work-tools`の`/thumbnail-gallery`が行う。Pages生成時に元の絵・配置・App参照の変更を検出した場合は画像を再撮影し、manifestを更新する。ハッシュだけを更新して再撮影済みとして扱わない。

鮮度検査では `manifest.json` の `sourceFiles` を照合する。撮影した4場面の絵素材は作品ソースを参照する。撮影時の `app-release.json`、作品の `dsl4-artifacts.lock.json` と、本編の4場面に映らない字幕選択画面の背景・ボタン6点は `capture-inputs/` に保存する。日英対応で字幕選択画面を変更した際は、撮影元コミットの画像を元のハッシュと照合し、以前の紹介画像と撮影記録を `site/thumbnail-history/` に残した。

画像はmanifestの内容ハッシュを含む`media/card-scenes-<hash>/`へ配信し、作品詳細ページから参照する。版付きSB3・Web・既存のcard-scenes URLは保持する。一覧側は同じmedia URLへ追従する。

切戻しは本変更をrevertし、以前の画像参照とPages生成へ戻す。App・npm公開は不要。
