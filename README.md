# まんじゅうこわい

TurboWarp 紙芝居の作品ソース、ビルド、GitHub Pages の公開設定を管理します。

- [作品の公開ページ](https://kubohiroya.github.io/turbowarp-kamishibai-samples-manju-kowai/)
- [移行元の Samples コミット](https://github.com/kubohiroya/turbowarp-kamishibai-samples/tree/d316974f90b6bb3e57e20b83cbf6abada5b0597c)
- [App 4.0.85 の公開版](https://github.com/kubohiroya/turbowarp-kamishibai-app/releases/tag/v4.0.85)

## ローカルビルド

`.nvmrc` の Node.js と `package.json` の pnpm を使います。`app-release.json` が指すコミットで App をチェックアウトし、App で `pnpm install --frozen-lockfile` と `pnpm run build:lib` を実行します。

```sh
pnpm install --frozen-lockfile
pnpm fetch:inputs
TURBOWARP_KAMISHIBAI_APP_ROOT=/path/to/verified-app pnpm build
```

`dist/pages/` が公開成果物です。公開中の版付きパスは `site/publication.json` にあります。

各公開版の案内ページとメタデータは `/<版ID>/` と `/<版ID>/metadata.json` に残します。退役した版は `legacy/pages-*` ブランチの検証済みスナップショットから ZIP を作り、GitHub Release の資産として公開して `site/previous-pages.json` に名前・サイズ・SHA-256・URL を記録します。

```sh
pnpm previous-pages:status
pnpm previous-pages:publish
```
