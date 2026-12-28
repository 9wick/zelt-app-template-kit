import assert from 'node:assert/strict';
import test from 'node:test';
import { Result } from '@praha/byethrow';
import { versionConditions, versionConflict } from 'zelt-app-template-kit/repository';

const check = (...values) => versionConditions(
  [{ source: {}, pre: null, next: { id: 'note', version: 1 }, assertions: values.map(value => ({ value })) }],
  id => ['book', 'note'].includes(id),
  () => undefined,
);

test('unknown and unversioned references cannot silently drop a condition', () => {
  for (const value of [{ id: 'unknown', version: 1 }, { id: 'book' }, { id: 'book', version: 0 }]) {
    assert.equal(check(value).error.error.code, 'UNSUPPORTED_ASSERTION');
  }
});

test('different ports can observe one row but cannot require two versions of it', () => {
  const first = { id: 'book', version: 1 };
  assert.deepEqual(Result.unwrap(check(first, { ...first })), [{ ...first, write: false }]);
  assert.deepEqual(check(first, { ...first, version: 2 }), Result.fail(versionConflict));
});
