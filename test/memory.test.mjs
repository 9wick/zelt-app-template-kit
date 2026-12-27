import assert from 'node:assert/strict';
import test from 'node:test';
import { Result } from '@praha/byethrow';
import {
  always,
  bind,
  clock,
  domainDefinitionKit,
  modelRules,
  provide,
  rule,
  ruleset,
} from 'domain-rules';
import * as v from 'valibot';
import { createRepositoryMemory } from 'zelt-app-template-kit/memory';

const { model } = domainDefinitionKit();
const book = model({
  name: 'book',
  schema: {
    key: v.object({ id: v.optional(v.string()) }),
    value: v.object({ title: v.string() }),
    persisted: v.object({ id: v.string(), title: v.string() }),
  },
});
const assignId = rule(book.onSave, {
  id: 'assignId',
  description: 'Assign the same ID to exercise duplicate detection',
  when: always,
  check: () => Result.succeed({ next: { id: '1' } }),
});
const domain = bind([modelRules(book).save(ruleset(assignId))], {
  providers: [provide(clock, () => Date.now())],
});
class Panic extends Error {
  constructor({ kind }) {
    super(kind);
  }
}
const createMemory = () => createRepositoryMemory(() => ({ book: new Map() }), Panic);

test('staging shadows the cache and invalidation removes both entries', async () => {
  const memory = createMemory();
  const { persistable } = Result.unwrap(
    await domain.book.create({ input: { title: 'new' }, actor: {} }),
  );
  await memory.withScope(async () => {
    memory.cacheMany('book', [{ id: '1', title: 'old' }]);
    assert.equal(memory.findBy('book', { id: '1' }).title, 'old');
    Result.unwrap(memory.stage('book', persistable));
    assert.equal(memory.findBy('book', { id: '1' }).title, 'new');
    assert.throws(() => memory.stage('book', persistable), /DUPLICATE_NEW_ID/);
    memory.invalidate('book', '1');
    assert.equal(memory.findBy('book', { id: '1' }), undefined);
  });
});

test('concurrent batches are isolated and detached tasks lose access after failure', async () => {
  const memory = createMemory();
  const { promise, resolve } = Promise.withResolvers();
  let detached;
  await Promise.all(
    ['first', 'second'].map(async (title) => {
      await assert.rejects(
        memory.withScope(async () => {
          memory.cacheMany('book', [{ id: '1', title }]);
          if (title === 'first') detached = promise.then(() => memory.findBy('book', { id: '1' }));
          await assert.rejects(
            memory.withScope(async () => {}),
            /NESTED_REPOSITORY_SCOPE/,
          );
          assert.equal(memory.findBy('book', { id: '1' }).title, title);
          throw new Error('abort');
        }),
        /abort/,
      );
    }),
  );
  resolve();
  assert.equal(await detached, undefined);
  assert.throws(() => memory.cacheMany('book', []), /MISSING_REPOSITORY_SCOPE/);
});

test('detached work cannot read staged or cached rows after a successful batch', async () => {
  const memory = createMemory();
  const { persistable } = Result.unwrap(
    await domain.book.create({ input: { title: 'new' }, actor: {} }),
  );
  const { promise, resolve } = Promise.withResolvers();
  const { detached } = await memory.withScope(async () => {
    Result.unwrap(memory.stage('book', persistable));
    memory.cacheMany('book', [{ id: '2', title: 'cached' }]);
    return {
      detached: promise.then(() => [
        memory.findBy('book', { id: '1' }),
        memory.findBy('book', { id: '2' }),
      ]),
    };
  });
  resolve();
  assert.deepEqual(await detached, [undefined, undefined]);
});
