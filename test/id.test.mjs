import assert from 'node:assert/strict';
import test from 'node:test';
import * as v from 'valibot';
import { createIdSchemas, idDigits } from 'zelt-app-template-kit/id';
import { createIdGenerator } from 'zelt-app-template-kit/id/generator';

const prefixes = { room: 'rom_', article: 'art_' };
const { entityId, idPattern } = createIdSchemas(prefixes);

test('keeps the template database pattern and rejects malformed and foreign IDs', () => {
  const next = createIdGenerator(prefixes);
  const room = entityId('room');
  const id = next('room');
  assert.deepEqual(idDigits, { timestamp: 9, counter: 3, random: 13 });
  assert.equal(idPattern('room'), '^rom_c[0-9a-z]{25}$');
  for (const schema of Object.values(room)) {
    assert.ok(v.is(schema, id));
    for (const invalid of [next('article'), id.toUpperCase(), id.slice(1), id + '0', id.slice(0, -1)]) {
      assert.equal(v.is(schema, invalid), false);
    }
  }
});

test('matches application prefixes literally', () => {
  const { entityId } = createIdSchemas({ book: 'b.k_' });
  const schema = entityId('book').id;
  assert.ok(v.is(schema, 'b.k_c' + '0'.repeat(25)));
  assert.equal(v.is(schema, 'bok_c' + '0'.repeat(25)), false);
});

test('orders IDs across equal timestamps and clock rollback per generator', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 36 });
  const next = createIdGenerator(prefixes);
  assert.match(next('room'), /^rom_c000000010000[0-9a-z]{13}$/);
  assert.match(next('room'), /^rom_c000000010001/);
  t.mock.timers.setTime(35);
  assert.match(next('room'), /^rom_c000000010002/);
  assert.match(createIdGenerator(prefixes)('room'), /^rom_c00000000z000/);
  t.mock.timers.setTime(37);
  assert.match(next('room'), /^rom_c000000011000/);
});

test('carries a full base36 counter into the timestamp', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 36 });
  const next = createIdGenerator(prefixes);
  for (let i = 0; i < 36 ** 3 - 1; i++) next('room');
  assert.match(next('room'), /^rom_c000000010zzz/);
  assert.match(next('room'), /^rom_c000000011000/);
});

test('issues and validates 30-character IDs across different prefix lengths', () => {
  const models = { room: 'r_', book: 'b.k_', article: 'article_', category: 'category_' };
  const next = createIdGenerator(models);
  const { entityId, idPattern } = createIdSchemas(models);
  for (const [model, prefix] of Object.entries(models)) {
    const id = next(model);
    assert.ok(id.startsWith(prefix + 'c'));
    assert.equal(id.length, 30);
    assert.match(id, new RegExp(idPattern(model)));
    const { existed } = entityId(model);
    assert.ok(v.is(existed, id));
    assert.equal(v.is(existed, id.slice(0, -1)), false);
    assert.equal(v.is(existed, id + '0'), false);
  }
});

test('rejects prefixes that leave fewer than eight random digits at setup', () => {
  const models = { room: 'r_', something: 'something_' };
  assert.throws(() => createIdSchemas(models), RangeError);
  assert.throws(() => createIdGenerator(models), RangeError);
});

test('rejects prefixes that would let a fixed-length ID match two models', () => {
  assert.throws(() => createIdSchemas({ room: 'ac', article: 'a' }), RangeError);
  const models = { room: 'a', article: 'ac_' };
  const next = createIdGenerator(models);
  assert.equal(v.is(createIdSchemas(models).entityId('room').id, next('article')), false);
});
