import assert from 'node:assert/strict';
import test from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

test('D1 batch distinguishes a stale reference from a constraint failure and rolls back both', async t => {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: 'export default {}',
    d1Databases: ['DB'],
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database('DB');
  await db.batch([
    db.prepare('CREATE TABLE guard (x INTEGER CONSTRAINT version_conflict CHECK (0))'),
    db.prepare('CREATE TABLE book (id INTEGER PRIMARY KEY, version INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE note (id INTEGER PRIMARY KEY, book_id INTEGER REFERENCES book)'),
    db.prepare('INSERT INTO book VALUES (1, 1)'),
  ]);
  const guard = expected => db.prepare('INSERT INTO guard SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM book WHERE id=1 AND version=?)').bind(expected);
  const save = (expected, id, required = expected + 1) => db.batch([
    guard(expected),
    db.prepare('UPDATE book SET version=version+1 WHERE id=1'),
    guard(required),
    db.prepare('INSERT INTO note VALUES (?, 1)').bind(id),
  ]);
  await save(1, 1);
  await assert.rejects(save(1, 2), /CHECK constraint failed: version_conflict/);
  await assert.rejects(save(2, 2, 2), /CHECK constraint failed: version_conflict/);
  await assert.rejects(save(2, 1), /UNIQUE constraint failed: note.id/);
  assert.equal(await db.prepare('SELECT version FROM book').first('version'), 2);
  assert.deepEqual((await db.prepare('SELECT * FROM note').all()).results, [{ id: 1, book_id: 1 }]);
});
