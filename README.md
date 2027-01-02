# zelt-app-template-kit

[Zelt アプリテンプレート](https://github.com/9wick/zelt-drizzle-domainrules-graphql-template) の HTTP 応答、ID 採番、Repository 生成と永続化を支える Node.js 向け ESM パッケージです。公開バージョンは全機能で共通です。ルートからの一括 export はなく、利用する機能を直接 import します。

| サブパス | 提供する機能 | 利用側で用意するパッケージ |
| --- | --- | --- |
| `/codegen` | Zelt の `repositoryPlugin` | `@zeltjs/cli`, `drizzle-metadata`, `drizzle-orm` |
| `/command-reply` | `toCommandReply` によるコマンドの Result から HTTP 応答への変換 | `@praha/byethrow`, `@zeltjs/core` |
| `/db` | Result によるロールバック、トランザクション境界の検証、PostgreSQL エラー分類 | `@praha/byethrow`, `postgres` |
| `/repository` | 生成コードが使う子行の読み込みと差分更新、制約エラーの変換、楽観ロックの競合エラー | `drizzle-orm`, `drizzle-metadata`, `postgres`, `@praha/byethrow` |
| `/repository/metadata` | Drizzle の `.meta()` と Repository 用の型拡張 | `drizzle-metadata`, `drizzle-orm` |
| `/id` | モデル別の ID 検証、ブランド型、DB 制約用の正規表現 | `valibot` |
| `/id/generator` | Node.js 用の ID 採番 | `valibot` |
| `/version` | 楽観ロック用の `VersionSchema` と保存ルール `advanceVersion` | `domain-rules`, `@praha/byethrow`, `valibot` |
| `/memory` | `createRepositoryMemory` による未保存変更とキャッシュの管理 | `domain-rules`, `@praha/byethrow` |

各機能の peer は optional です。使用する機能に必要なものをアプリ側でインストールしてください。生成された Repository は実行時にもこのキットを使用するため、キットをサーバーの `dependencies` に追加します。

## コマンドの HTTP 応答

`import { toCommandReply } from "zelt-app-template-kit/command-reply"` で読み込み、コントローラーから `return toCommandReply(result)` を返します。成功時は値をそのまま返します。失敗時はエラー直下の `$` で始まるキーを本文と型から除き、HTTP 422 の JSON を返します。

## テンプレートへの組み込み

スキーマを定義するファイルで `import 'zelt-app-template-kit/repository/metadata'` を読み込みます。対象テーブルには `.meta({ repository: true })`、主キーの `id`、更新可能な非 null 数値の `version` が必要です。子テーブルでは親への外部キーに `.meta({ repositoryChild: { field: 'items', select: 'row' } })` を指定します。

`server/zelt.config.ts` で、生成コードに依存するプラグインより先に登録します。

```ts
import { repositoryPlugin } from 'zelt-app-template-kit/codegen';
import * as schema from './src/infra/db/schema';

// defineConfig の plugins 配列に追加
repositoryPlugin({ schema, target: 'pg' })
```

`target` は生成時に選びます。変更後は `zelt build` で再生成してください。

| target | 採番・検索 | save・insertMany・delete |
| --- | --- | --- |
| `pg-rls`（省略時） | スコープ必須。検索には `transactionClient` を使用 | スコープ必須 |
| `pg` | スコープ不要。検索には `client` を使用 | スコープ必須 |

`pg-rls` はトランザクション内でテナント情報などを設定するアプリ向けです。RLS の有効化、ポリシー定義、接続へのテナント情報の設定はアプリ側で行います。キャッシュや stage を使う場合も、異なるテナント間でメモリのスコープを共有しないでください。

モデル別の Repository に `delete()` を生成します。呼び出しには domain-rules の `Deletable` が必要です。削除時に ID とバージョンを照合し、対象行がなければ `CONFLICT` を返します。

`zelt build` で次のファイルを生成します。

- `src/generated/repositories.ts` にモデル別の Repository、バージョンによる楽観ロック、子行の同期処理を生成します。
- `src/generated/repository-models.ts` にモデル別の型と Zelt に注入する `RepositoryMemory` を生成します。既存の import を維持する場合、`src/infra/repository/repository.memory.ts` は次の1行で置き換えられます。

```ts
export { RepositoryMemory } from '../../generated/repository-models';
```

生成先と import 先はテンプレートの規約に固定しています。生成コードは `@app/domain` と `@app/domain/id`、`@zeltjs/core`、Valibot、上表のランタイムに依存します。アプリには `src/infra/db/` の schema、DrizzleService、database-error の toServerError と violatedConstraint、`src/infra/id.service.ts` の IdService、`src/shared/server-error.ts` の Panic を残します。ID の接頭辞、制約と業務エラーの対応、検索条件、トランザクション境界はアプリが決めます。

## 共通 Repository での保存

`domain-rules@0.2.2-beta.4` を使い、`zelt build` で再生成します。`src/generated/repositories.ts` の `Repository` が複数モデルの Persistable を配列順に保存します。トランザクション境界はユースケースが決めます。生成した Repository は DrizzleService から Zelt の現在のコンテキストにある接続を取得します。非同期処理をまたいで接続を共有するため、アプリの起動時に `@zeltjs/core/async-context` の `enableAsyncContext()` を呼びます。

`pg` では、採番や検索を行うルールを実行し、保存時にだけユースケースで `db.withResultTransaction` を開けます。スコープ内で検索すると、Zelt の `client` がそのトランザクションの接続を返します。

```ts
const created = await book.create({ input, actor });
if (Result.isFailure(created)) return created;
return db.withResultTransaction(() => repo.save([created.value.persistable]));
```

`pg-rls` では、採番・検索を含めて最初の Repository 呼び出し前にスコープを開きます。キャッシュに値がある場合も同じです。両モードとも、スコープ外で書き込むと空配列でも `MISSING_TRANSACTION` になります。

スコープの終了時に Success ならコミットし、Failure または例外ならロールバックします。既にスコープ内にいる場合はそのまま Repository を呼びます。Repository はセーブポイントを作らないため、途中の Failure を成功に変えると先行する変更が確定するおそれがあります。

```ts
// 単体
return db.withResultTransaction(() => repo.save([book]));

// 独立した変更をまとめる場合
return db.withResultTransaction(() => repo.save([book, ...authors]));
```

スコープ内の `repo.save([])` は書き込みを行わず成功します。後続のルールが保存前の値を読むときだけ、同じ RepositoryMemory を共有するスコープで stage します。

```ts
return db.withResultTransaction(() =>
  memory.withScope(async () => {
    const created = await book.create({ input, actor });
    if (Result.isFailure(created)) return created;
    const one = created.value.persistable;
    const staged = memory.stage(one);
    if (Result.isFailure(staged)) return staged;

    const added = await note.create({ input: { bookId: open(one).next.id }, actor });
    if (Result.isFailure(added)) return added;
    return repo.save([one, added.value.persistable]);
  }),
);
```

`assertUnchanged(findBook)` のように指定した参照は ID からテーブルを解決し、保存時に version を照合します。参照先を共有ロックし、更新対象は更新ロックを取ります。子行を含む変更が必ず親の version に反映されるモデルだけが対象です。集計結果や存在しないことの保証には使えません。port は ID と version を保ったコピーも返せます。

各 Persistable の書き込み直前に、その時点の DB の版を照合します。たとえば A が Blog を v3 から v4 に更新し、B が Blog v4 を要求する場合、開始時が v3 なら `save([A, B])` は成功し、`save([B, A])` は失敗します。すでに別の更新で v4 になっていれば `save([B])` も成功します。同じ版に至った経緯や内容の一致までは保証しません。

- `CONFLICT` は対象行や参照先が消えた場合、または版が異なる場合に返ります。新規作成でも発生します。
- `DUPLICATE_WRITE` は同じ ID への重複書き込み、`UNSUPPORTED_ASSERTION` は対象を解決できない条件を示します。

モデル別の save、insertMany、delete も参照条件を確認します。既存のエラーコードを網羅しているアプリは上記のコードを追加してください。D1 はローカルでの batch の検証段階で、生成先は PostgreSQL です。

## ID の定義と採番

テンプレートの `packages/domain/src/id.ts` には既存の `idPrefix` を全モデル分残します。モデルごとに異なる接頭辞を指定してください。`a` と `ac` のように同じ ID が両方の形式に一致する組み合わせは初期化時に拒否します。接頭辞の末尾を `_` に揃えると重複を避けられます。以下は2モデルの例です。

```ts
import { createIdSchemas } from 'zelt-app-template-kit/id';

export { idDigits } from 'zelt-app-template-kit/id';
export const idPrefix = { room: 'rom_', article: 'art_' } as const;
export type IdModel = keyof typeof idPrefix;
export const { entityId, idPattern } = createIdSchemas(idPrefix);
```

`entityId('room')` は入力用の `id`、新規採番用の `issued`、存在確認済みの `existed`、両方を受ける `assigned` を返します。文字列の検証には同じ `idPattern('room')` を使い、スキーマ自体は存在確認を行いません。

`server/src/infra/id.service.ts` では、サービスごとに採番関数を1つ作ります。

```ts
import { idPrefix } from '@app/domain';
import { Injectable } from '@zeltjs/core';
import { createIdGenerator } from 'zelt-app-template-kit/id/generator';

@Injectable()
export class IdService {
  readonly next = createIdGenerator(idPrefix);
}
```

ID は接頭辞を含めて30文字です。接頭辞と `c` に続けて、36進数の時刻9桁、カウンター3桁、残りを乱数で埋めます。`rom_` なら乱数は13桁、`article_` なら9桁です。`idDigits.random` は接頭辞が4文字の場合の桁数です。乱数を最低8桁確保するため、接頭辞は9文字までです（JavaScript の `string.length` 換算）。

旧形式で接頭辞が4文字以外の ID を保存している場合は、新しい検証に通りません。切り替え前に保存済み ID、参照先、DB の制約を合わせて移行してください。

同じ採番関数を使う限り、同一モデルの ID は時計が戻った場合やカウンターがあふれた場合も辞書順に増えます。

## トランザクションと DB エラー

テンプレートの `DrizzleService` では、`@zeltjs/db` の `DatabaseService` が ALS で現在の接続を伝播します。次の3箇所で kit を使います。

```ts
import { rejectNestedTransaction, requireTransaction, withResultTransaction } from 'zelt-app-template-kit/db';

// DrizzleService 内
transaction<T>(client: Database, fn: (tx: Database) => Promise<T>): Promise<T> {
  rejectNestedTransaction(client, this.ready.client, Panic);
  return client.transaction(fn);
}

withResultTransaction<T, E>(fn: () => Result.ResultMaybeAsync<T, E>): Result.ResultAsync<T, E> {
  return withResultTransaction((run) => this.withTransaction(run), fn);
}

get transactionClient(): Database {
  return requireTransaction(this.client, this.ready.client, Panic);
}
```

`withResultTransaction` はコールバックの成功時にコミットし、`Result.fail` の場合はロールバック後に元の Failure を返します。例外は呼び出し元に伝わります。第1引数にはコールバックの例外でロールバックし、その例外を再送出する関数を渡してください。

境界の検証には、トランザクション中だけ通常のクライアントと異なるインスタンスを返す仕組みが必要です。ネスト時には `NESTED_TRANSACTION`、トランザクション外での `transactionClient` 取得時には `MISSING_TRANSACTION` をアプリの `Panic` に渡します。

`src/infra/db/database-error.ts` からは `export { violatedConstraint } from 'zelt-app-template-kit/db'` で制約名の取得を再公開できます。`toServerError` では既存のサーバーエラーをそのまま返し、それ以外に `classifyDatabaseError(error)` を使います。postgres.js のエラーと Drizzle が `cause` に格納したエラーを扱えます。

| 分類結果 | テンプレート側の扱い |
| --- | --- |
| `DB_CONFLICT` / `DB_UNAVAILABLE` | `kind` と `code` を `TemporaryServerError` に渡す |
| `CONSTRAINT_VIOLATION` | 業務エラーに対応しなかった場合は `code` を `sqlstate` として、`constraint` とともに `UNMAPPED_CONSTRAINT_VIOLATION` の Panic に渡す |
| `undefined` | `UNCLASSIFIED` の Panic に変換する |

## DB 制約と業務エラー

親テーブルと子テーブルの `constraintErrors` に、制約名と業務エラーコードの対応を指定します。たとえば `constraintErrors: { book_title_key: 'TITLE_TAKEN' }` と指定すると、生成された Repository の保存失敗の型に `'TITLE_TAKEN'` が含まれます。DB でのみ検出するエラーをドメインルールにも定義する必要はありません。

以前の生成コードが `ConstraintErrors` を import している場合は、キットの更新後に `zelt build` で再生成してください。

## 楽観ロック

テンプレートでは、既存の版管理ルールをそのまま使えます。キットに一本化する場合は `@app/domain` の `dependencies` にもキットを追加し、`packages/domain/src/version.ts` を次の1行に置き換えます。

```ts
export { advanceVersion, VersionSchema } from 'zelt-app-template-kit/version';
```

新しいモデルでは、永続化用のスキーマに `version: VersionSchema` を含め、保存ルールに `.add(rule(book.onSave, advanceVersion))` を追加します。`book` は対象のモデルに置き換えてください。新規作成時は 1、更新時は読み込んだ版に 1 を足した値になります。

`zelt build` で再生成すると、独自ルールで更新後の版が元の版以下になる場合は保存前にサーバーエラーになります。サーバーが検証用に読み込んだ後、保存や削除の前に別の更新が確定した場合は `CONFLICT` が返ります。画面を開いてからサーバーが読み込むまでの変更は検出しません。

## Memory を単独で使う場合

`createRepositoryMemory<Models, Keys>(createIndexes, Panic)` にモデル名から domain-rules のモデル型への対応、同じ名前から ID 型への対応を渡します。`createIndexes` は呼び出しごとにモデル別の新しい Map を返します。`Panic` はスコープの誤用や新規 ID 衝突を受け取るエラーコンストラクタです。

生成された `RepositoryMemory` の `findBy` と `staged` は、同じスコープで stage した行も `ExistingRoom` などの存在確認済みの型で返します。元の `Persistable` は変わらず、新規作成した行はそのまま INSERT できます。

`withScope` 内で `cacheMany` に存在確認済みの行を渡し、`stage` に検証済みの Persistable を渡します。`findBy` は未保存変更、キャッシュの順に検索し、見つからなければ undefined を返します。DB への問い合わせと保存後の `invalidate` は生成された Repository が行います。スコープを抜けると変更とキャッシュは破棄されます。

## テンプレートへの追従チェック

Node.js 24 で `zelt-template-check <template.config.json> <アプリのルート>` を実行します。利用側の peer は `typescript@6.0.3`、`valibot@1.6.0`、`@praha/byethrow@0.13.0` です。このリポジトリからは次のように試せます。

```sh
pnpm build
node dist/template-check/cli.js ../template/template.config.json ../app
```

設定ファイルのあるディレクトリをテンプレートのルートとし、両方のリポジトリの `root` 以下を照合します。

```json
{
  "root": "server/src",
  "ignore": ["generated/**", "test/**", "**/*.test.ts"],
  "defaultThreshold": 0.9,
  "strictDirs": ["usecase", "api/http/command"],
  "rules": [
    { "pattern": "app.ts", "required": true },
    { "pattern": "infra/db/drizzle.service.ts", "required": true },
    { "pattern": "api/http/command/{category}.controller.ts", "similarity": "method" },
    { "pattern": "job/{category}/{name}.handler.ts", "threshold": 0.7 },
    { "pattern": "usecase/{category}/{action}.usecase.ts" },
    { "pattern": "usecase/{category}/{category}.input.ts", "similarity": false }
  ]
}
```

- 両側で `ignore` に一致するファイルを先に除外します。判定には Node.js の `path.posix.matchesGlob` を使います。
- `strictDirs` 配下でどのルールにも一致しないファイルは UNMATCHED です。全域を検査するには `["."]`、未定義のファイルをすべて許可するには `[]` を指定します。指定範囲外でも一致したルールは適用し、複数に一致すると AMBIGUOUS です。
- `{name}` はスラッシュを含まない1文字以上に一致します。同じパターンで名前を繰り返すと同じ値が必要です。値はファイル間では共有しません。
- `required: true` のルールに一致するファイルがアプリに1件もなければ MISSING です。省略時は任意です。
- 類似度を検査するルールにはテンプレート側の見本が1件以上必要です。`similarity` が省略または `true` の場合、アプリの各ファイルを同じルールの全見本と比較し、最高点が `threshold`（省略時は `defaultThreshold`）以上なら PASS です。しきい値は 0〜1 で指定します。
- `"similarity": "method"` では、アプリの各クラスメソッドを同じルールの全見本メソッドと比較し、最高点で個別に PASS・LOW を判定します。出力は `order.controller.ts#OrderController.add → book.controller.ts#BookController.save` の形式です。クラス内の他のメソッドの数や順序は点数に影響しません。
  - 対象は実装のあるメソッド宣言で、デコレーター、引数、戻り値の型、本体を含めて比較します。コンストラクター、アクセサー、関数を代入したフィールドは対象外です。
  - テンプレート側でルール全体に対象がなければ NO_EXAMPLE、アプリ側で一致したファイルに対象がなければ NO_METHOD です。
- `similarity: false` はパスだけを検査します。見本は不要で、`threshold` は指定できません。PASS・LOW の件数には含めません。
- 旧形式の `threshold` と `patterns` も引き続き使えます。新形式では `defaultThreshold` と `rules` に移し、`strictDirs` を `["."]` にすると同じ判定になります。
- TypeScript の構文木をノードの種類と入れ子、呼び出したメソッド名の列に変換します。import 宣言、変数名、リテラルの値は比較しません。類似度は 1 から編集距離を長い方の列長で割った値を引きます。両方空なら 1 です。100% でもソースの完全一致や動作の一致は意味しません。
- 終了コードは全件準拠で 0、アプリ側の必須ファイル不足・パターン不一致・重複・類似度不足・対象なしで 1、設定・見本・読み込みの問題で 2 です。
