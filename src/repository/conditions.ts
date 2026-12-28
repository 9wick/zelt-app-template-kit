import { Result } from '@praha/byethrow';
import { versionConflict } from './save-failure.js';

type Version = { readonly id: string; readonly version: number };
type Condition = Version & { readonly write: boolean };
type Change = {
  readonly source: object;
  readonly pre: Version | null;
  readonly next?: Version;
  readonly assertions: readonly { readonly value: object }[];
};

export type ConditionFailure = typeof versionConflict | {
  readonly step: 'save';
  readonly error: { readonly code: 'UNSUPPORTED_ASSERTION' | 'DUPLICATE_WRITE' | 'INVALID_STAGE' };
};

function isVersion(value: object): value is Version {
  return 'id' in value && typeof value.id === 'string' && 'version' in value &&
    typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0;
}

export function versionConditions(
  changes: readonly Change[],
  known: (id: string) => boolean,
  stagedSource: (value: object) => object | null | undefined,
): Result.Result<readonly Condition[], ConditionFailure> {
  const conditions = new Map<string, Condition>();
  const writes = new Set<string>();
  const previous = new Set<object>();
  for (const { source, pre, next, assertions } of changes) {
    const id = next?.id ?? pre?.id;
    if (!id || !known(id) || (pre && pre.id !== id))
      return Result.fail({ step: 'save', error: { code: 'UNSUPPORTED_ASSERTION' } } as const);
    if (writes.has(id))
      return Result.fail({ step: 'save', error: { code: 'DUPLICATE_WRITE' } } as const);
    for (const { value } of assertions) {
      if (!isVersion(value) || !known(value.id))
        return Result.fail({ step: 'save', error: { code: 'UNSUPPORTED_ASSERTION' } } as const);
      const origin = stagedSource(value);
      if (origin !== undefined) {
        if (!origin || !previous.has(origin))
          return Result.fail({ step: 'save', error: { code: 'INVALID_STAGE' } } as const);
        continue;
      }
      const existing = conditions.get(value.id);
      if (writes.has(value.id) || (existing && existing.version !== value.version))
        return Result.fail(versionConflict);
      conditions.set(value.id, { id: value.id, version: value.version, write: false });
    }
    const expected = conditions.get(id);
    if (expected && expected.version !== pre?.version) return Result.fail(versionConflict);
    if (pre) conditions.set(id, { id, version: pre.version, write: true });
    previous.add(source);
    writes.add(id);
  }
  // Acquire the strongest required lock first, in the same order across batches.
  return Result.succeed([...conditions.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
