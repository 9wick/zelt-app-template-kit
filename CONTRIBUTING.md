# 開発ガイド

## ビルドとテスト

Node.js 24 と pnpm 10.26.0 を使用します。統合テストには Docker が必要です。Testcontainers がテスト用の PostgreSQL 17.2 を起動し、終了時に破棄します。

```sh
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test` は TypeScript をビルドし、Node.js のテストランナーで `test/*.test.mjs` を実行します。統合テストではテスト用アプリに Repository を生成し、型チェックと実 DB での動作確認を行います。テストはこの命名規則で追加してください。GitHub Actions でもプルリクエストの作成・更新時と `main` への push 時に同じ手順を実行します。

`pnpm pack` はビルド後に配布用 tarball を作成します。

## npm リリース

[release-flow](https://github.com/9wick/release-flow) でバージョンを決め、テストに通ったコミットを公開します。リポジトリの `package.json` のバージョンを手動で更新する必要はありません。

- `main` への push で `zelt-app-template-kit@beta` を公開し、`main` から `release` へのドラフト PR を作成・更新します。
- 通常版を出すときは、PR タイトルをバージョン番号（例 `0.1.0`）にし、本文の `release-flow:notes` マーカー内にリリースノートを書きます。ドラフトを解除し、`Release version and notes` と CI の成功を確認して **Create a merge commit** でマージします。`latest` で npm に公開した後、Git タグと GitHub Release を作成します。`release` への直接 push では公開されません。
