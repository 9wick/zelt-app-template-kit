import { AsyncLocalStorage } from 'node:async_hooks';
import { Result } from '@praha/byethrow';
import { open, type Model as DomainModel, type Persistable, type Persisted } from 'domain-rules';

type MemoryPanic =
  | { kind: 'NESTED_REPOSITORY_SCOPE' | 'MISSING_REPOSITORY_SCOPE' }
  | { kind: 'DUPLICATE_NEW_ID'; id: string };

export function createRepositoryMemory<
  Models extends Record<
    string,
    DomainModel<string, unknown, unknown, unknown, unknown, { id: string }>
  >,
  Keys extends Record<keyof Models, string>,
>(
  createIndexes: () => {
    [K in keyof Models]: Map<Keys[K] | Persisted<Models[K]>['id'], Readonly<Persisted<Models[K]>>>;
  },
  Panic: new (detail: MemoryPanic) => Error,
) {
  type Model = keyof Models;
  type Row<K extends Model> = Readonly<Persisted<Models[K]>>;
  type LookupId<K extends Model> = Keys[K] | Row<K>['id'];
  type Indexes = ReturnType<typeof createIndexes>;
  type Scope = { token: symbol; staged: Indexes; cache: Indexes };

  const origins = new WeakMap<object, { change: object; scope: symbol }>();
  const storage = new AsyncLocalStorage<{ scope: Scope | undefined }>();

  async function withScope<T>(run: () => Promise<T>): Promise<T> {
    if (storage.getStore()?.scope) throw new Panic({ kind: 'NESTED_REPOSITORY_SCOPE' });
    const context: { scope: Scope | undefined } = {
      scope: { token: Symbol(), staged: createIndexes(), cache: createIndexes() },
    };
    return storage.run(context, async () => {
      try {
        return await run();
      } finally {
        // Detached async work can inherit the context beyond the batch lifetime.
        context.scope = undefined;
      }
    });
  }

  function stage<K extends Model>(
    model: K,
    change: Persistable<Models[NoInfer<K>], 'create'>,
  ): Result.Result<void, never>;
  function stage<K extends Model>(
    model: K,
    change: Persistable<Models[NoInfer<K>]>,
  ): Result.Result<void, { readonly code: 'STAGING_DUPLICATE'; readonly id: Row<K>['id'] }>;
  function stage<K extends Model>(model: K, change: Persistable<Models[NoInfer<K>]>) {
    const { staged: indexes, token } = requireScope();
    const staged = indexes[model];
    const { pre, next } = open(change);
    if (staged.has(next.id)) {
      if (pre === null) throw new Panic({ kind: 'DUPLICATE_NEW_ID', id: next.id });
      return Result.fail({ code: 'STAGING_DUPLICATE', id: next.id } as const);
    }
    const row = { ...next };
    origins.set(row, { change, scope: token });
    staged.set(next.id, row);
    return Result.succeed();
  }

  function stagedSource(value: object) {
    const origin = origins.get(value);
    if (!origin) return undefined;
    // An escaped reference must never fall back to matching a coincidental DB version.
    return origin.scope === storage.getStore()?.scope?.token ? origin.change : null;
  }

  function cacheMany<K extends Model>(model: K, rows: readonly Row<NoInfer<K>>[]) {
    const cache = requireScope().cache[model];
    for (const row of rows) cache.set(row.id, row);
  }

  function findBy<K extends Model>(model: K, { id }: { id: Keys[NoInfer<K>] }): Row<K> | undefined {
    const scope = storage.getStore()?.scope;
    return scope?.staged[model].get(id) ?? scope?.cache[model].get(id);
  }

  function staged<K extends Model>(model: K): ReadonlyMap<LookupId<K>, Row<K>> | undefined {
    return storage.getStore()?.scope?.staged[model];
  }

  function invalidate<K extends Model>(model: K, id: Keys[NoInfer<K>]) {
    const scope = storage.getStore()?.scope;
    scope?.staged[model].delete(id);
    scope?.cache[model].delete(id);
  }

  function requireScope(): Scope {
    const scope = storage.getStore()?.scope;
    if (!scope) throw new Panic({ kind: 'MISSING_REPOSITORY_SCOPE' });
    return scope;
  }
  return { withScope, stage, stagedSource, cacheMany, findBy, staged, invalidate };
}
