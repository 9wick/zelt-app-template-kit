import { Result } from '@praha/byethrow';
import { versionConflict } from './save-failure.js';

type Version = { readonly id: string; readonly version: number };
type Condition = Version & { readonly write: boolean };
type Change = {
  readonly pre: Version | null;
  readonly next?: Version;
  readonly assertions: readonly { readonly value: object }[];
};

export type ConditionFailure = typeof versionConflict | {
  readonly step: 'save';
  readonly error: { readonly code: 'UNSUPPORTED_ASSERTION' | 'DUPLICATE_WRITE' };
};

function isVersion(value: object): value is Version {
  return 'id' in value && typeof value.id === 'string' && 'version' in value &&
    typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version > 0;
}

export function versionConditions(
  { pre, next, assertions }: Change,
  known: (id: string) => boolean,
): Result.Result<readonly Condition[], ConditionFailure> {
  const id = next?.id ?? pre?.id;
  if (!id || !known(id) || (pre && pre.id !== id))
    return Result.fail({ step: 'save', error: { code: 'UNSUPPORTED_ASSERTION' } } as const);

  const conditions = new Map<string, Condition>();
  if (pre) conditions.set(id, { id, version: pre.version, write: true });
  for (const { value } of assertions) {
    if (!isVersion(value) || !known(value.id))
      return Result.fail({ step: 'save', error: { code: 'UNSUPPORTED_ASSERTION' } } as const);
    const existing = conditions.get(value.id);
    if (existing && existing.version !== value.version) return Result.fail(versionConflict);
    if (!existing) conditions.set(value.id, { id: value.id, version: value.version, write: false });
  }
  return Result.succeed([...conditions.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
