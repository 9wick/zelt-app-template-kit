# zelt-app-template-kit

[Zelt アプリテンプレート](https://github.com/9wick/zelt-drizzle-domainrules-graphql-template) の Repository 生成と永続化を支える Node.js 向け ESM パッケージです。公開バージョンは全機能で共通です。ルートからの一括 export はなく、利用する機能を直接 import します。

| サブパス | 提供する機能 | 利用側で用意するパッケージ |
| --- | --- | --- |
| `/codegen` | Zelt の `repositoryPlugin` | `@zeltjs/cli`, `drizzle-metadata`, `drizzle-orm` |
| `/repository` | 生成コードが使う子行の読み込みと差分更新、制約エラーの変換、楽観ロックの競合エラー | `drizzle-orm`, `drizzle-metadata`, `postgres`, `@praha/byethrow` |
| `/repository/metadata` | Drizzle の `.meta()` と Repository 用の型拡張 | `drizzle-metadata`, `drizzle-orm` |
| `/memory` | `createRepositoryMemory` による未保存変更とキャッシュの管理 | `domain-rules`, `@praha/byethrow` |

各機能の peer は optional です。使用する機能に必要なものをアプリ側でインストールしてください。生成された Repository は実行時にもこのキットを使用するため、キットをサーバーの `dependencies` に追加します。

## テンプレートへの組み込み

スキーマを定義するファイルで `import 'zelt-app-template-kit/repository/metadata'` を読み込みます。対象テーブルには `.meta({ repository: true })`、主キーの `id`、更新可能な非 null 数値の `version` が必要です。子テーブルでは親への外部キーに `.meta({ repositoryChild: { field: 'items', select: 'row' } })` を指定します。

`server/zelt.config.ts` で、生成コードに依存するプラグインより先に登録します。

```ts
import { repositoryPlugin } from 'zelt-app-template-kit/codegen';
import * as schema from './src/infra/db/schema';

// defineConfig の plugins 配列に追加
repositoryPlugin({ schema })
```

すべての Repository に `delete()` を生成します。呼び出しには domain-rules の `Deletable` が必要です。削除時に ID とバージョンを照合し、対象行がなければ `CONFLICT` を返します。

`zelt build` で次のファイルを生成します。

- `src/generated/repositories.ts` にモデル別の Repository、バージョンによる楽観ロック、子行の同期処理を生成します。
- `src/generated/repository-models.ts` にモデル別の型と Zelt に注入する `RepositoryMemory` を生成します。既存の import を維持する場合、`src/infra/repository/repository.memory.ts` は次の1行で置き換えられます。

```ts
export { RepositoryMemory } from '../../generated/repository-models';
```

生成先と import 先はテンプレートの規約に固定しています。生成コードは `@app/domain` と `@app/domain/id`、`@zeltjs/core`、Valibot、上表のランタイムに依存します。アプリには `src/infra/db/` の schema、DrizzleService、database-error の toServerError と violatedConstraint、`src/infra/id.service.ts` の IdService、`src/shared/server-error.ts` の Panic を残します。ID 採番、制約と業務エラーの対応、検索条件、トランザクション境界はアプリが決めます。

## Memory を単独で使う場合

`createRepositoryMemory<Models, Keys>(createIndexes, Panic)` にモデル名から domain-rules のモデル型への対応、同じ名前から ID 型への対応を渡します。`createIndexes` は呼び出しごとにモデル別の新しい Map を返します。`Panic` はスコープの誤用や新規 ID 衝突を受け取るエラーコンストラクタです。

`withScope` 内で `cacheMany` に取得済みの行を渡し、`stage` に検証済みの Persistable を渡します。`findBy` は未保存変更、キャッシュの順に検索し、見つからなければ undefined を返します。DB への問い合わせと保存後の `invalidate` は生成された Repository が行います。スコープを抜けると変更とキャッシュは破棄されます。

## 開発

Node.js 24 と pnpm 10.26.0 を使用します。

```sh
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test` は TypeScript をビルドし、Node.js のテストランナーで `test/*.test.mjs` を実行します。テストはこの命名規則で追加してください。GitHub Actions でもプルリクエストの作成・更新時と `main` への push 時に同じ手順を実行します。

`pnpm pack` はビルド後に配布用 tarball を作成します。
