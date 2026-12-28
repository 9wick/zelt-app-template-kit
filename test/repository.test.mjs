import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Result } from '@praha/byethrow';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { bind, clock, open, provide } from 'domain-rules';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { repositoryPlugin } from 'zelt-app-template-kit/codegen';
import { noteRules, newNoteId, bookRules, findBook, newBookId, unchangedVersionRules } from './fixture/src/domain.ts';
import * as schema from './fixture/src/infra/db/schema.ts';
import { DrizzleService } from './fixture/src/infra/db/drizzle.service.ts';
import { IdService } from './fixture/src/infra/id.service.ts';

test('generated repositories in a consumer application', async (t) => {
  await mkdir('.tmp', { recursive: true });
  const cwd = await mkdtemp(resolve('.tmp', 'consumer-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await cp('test/fixture', cwd, { recursive: true });
  await repositoryPlugin({ schema }).preBuild({ cwd, registerGeneratedFile() {} });
  execFileSync(
    process.execPath,
    [fileURLToPath(import.meta.resolve('typescript/bin/tsc')), '-p', cwd],
    {
      stdio: 'inherit',
    },
  );
  const { BookRepository, NoteRepository, Repository } = await import(
    pathToFileURL(resolve(cwd, 'src/generated/repositories.ts'))
  );
  const { RepositoryMemory } = await import(
    pathToFileURL(resolve(cwd, 'src/generated/repository-models.ts'))
  );
  const container = await new PostgreSqlContainer('postgres:17.2').start();
  const sql = postgres(container.getConnectionUri());
  t.after(async () => {
    try {
      await sql.end();
    } finally {
      await container.stop();
    }
  });
  await sql`CREATE TABLE book (id text PRIMARY KEY, title text UNIQUE NOT NULL, version integer NOT NULL)`;
  await sql`CREATE TABLE page (id text PRIMARY KEY, book_id text NOT NULL REFERENCES book ON DELETE CASCADE, body text NOT NULL)`;
  await sql`CREATE TABLE note (id text PRIMARY KEY, book_id text NOT NULL REFERENCES book, version integer NOT NULL)`;
  const db = new DrizzleService(drizzle(sql));
  const memory = new RepositoryMemory();
  const repo = (client) => new BookRepository(new IdService(), client, memory);
  const books = repo(db);
  const notes = new NoteRepository(new IdService(), db, memory);
  const writer = new Repository(db, memory);
  const providers = [
    provide(newNoteId, () => notes.newId()),
    provide(clock, Date.now),
    provide(findBook, (id) => books.findById(id)),
    provide(newBookId, () => books.newId()),
  ];
  const { book, note } = bind([bookRules, noteRules], { providers });
  const create = async (title, pages = []) =>
    Result.unwrap(await book.create({ input: { title, pages }, actor: {} })).persistable;
  const read = async (id) => Result.unwrap(await books.findById(id));
  const conflict = Result.fail({ step: 'save', error: { code: 'CONFLICT' } });

  const attach = async (bookId) =>
    Result.unwrap(await note.create({ input: { bookId }, actor: {} })).persistable;

  await t.test('array saves are atomic, including empty and duplicate batches', async () => {
    Result.unwrap(await new Repository({}, memory).save([]));
    const first = await create('Atomic', [{ id: 'atomic-page', body: 'test' }]);
    const second = await create('Atomic');
    assert.equal((await writer.save([first, first])).error.error.code, 'DUPLICATE_WRITE');
    assert.equal((await writer.save([first, second])).error.error.code, 'TITLE_TAKEN');
    assert.equal(await read(open(first).next.id), null);
    assert.equal((await sql`SELECT * FROM page WHERE id='atomic-page'`).length, 0);
    Result.unwrap(await writer.save([first, await create('Independent')]));
    assert.equal((await read(open(first).next.id)).pages.length, 1);
  });

  await t.test('a staged creation must precede its dependent note in the same save', async () => {
    const one = await create('Staged');
    const id = open(one).next.id;
    await memory.withScope(async () => {
      Result.unwrap(memory.stage(one));
      const two = await attach(id);
      for (const batch of [[two], [two, one]]) {
        assert.deepEqual(await writer.save(batch), conflict);
      }
      Result.unwrap(await writer.save([one, two]));
      assert.equal(memory.findBy('book', { id }), undefined);
      assert.equal(Result.unwrap(await notes.findById(open(two).next.id)).bookId, id);
    });
  });

  await t.test('each assertion reads the version at its own position in the batch', async () => {
    const initial = await create('Initial');
    const id = open(initial).next.id;
    Result.unwrap(await writer.save([initial]));
    const edit = async title => Result.unwrap(await book.update({
      input: { id, title, pages: [] }, actor: {},
    })).persistable;
    await memory.withScope(async () => {
      const update = await edit('Updated');
      Result.unwrap(memory.stage(update));
      const dependent = await attach(id);
      assert.deepEqual(await writer.save([dependent]), conflict);
      assert.deepEqual(await writer.save([dependent, update]), conflict);
      Result.unwrap(await writer.save([update, dependent]));
      assert.equal((await read(id)).version, 2);
    });
    const escaped = await memory.withScope(async () => {
      const update = await edit('Losing');
      Result.unwrap(memory.stage(update));
      const dependent = await attach(id);
      await sql`UPDATE book SET version=3, title='Winning' WHERE id=${id}`;
      assert.deepEqual(await writer.save([dependent, update]), conflict);
      assert.equal(Result.unwrap(await notes.findById(open(dependent).next.id)), null);
      assert.deepEqual(await writer.save([update, dependent]), conflict);
      return dependent;
    });
    Result.unwrap(await writer.save([escaped]));
    assert.equal((await read(id)).title, 'Winning');
  });

  await t.test('a stale assertion rolls back a preceding update, but can run before it', async () => {
    const initial = await create('Before');
    const id = open(initial).next.id;
    Result.unwrap(await writer.save([initial]));
    const dependent = await attach(id);
    const update = Result.unwrap(await book.update({
      input: { id, title: 'After', pages: [] }, actor: {},
    })).persistable;
    assert.deepEqual(await writer.save([update, dependent]), conflict);
    assert.equal((await read(id)).version, 1);
    Result.unwrap(await writer.save([dependent, update]));
    assert.equal((await read(id)).version, 2);
  });

  await t.test('reference locks survive until the outer commit or rollback', async () => {
    const original = await create('Locked');
    const id = open(original).next.id;
    Result.unwrap(await writer.save([original]));
    const dependent = await attach(id);
    const abort = Result.fail({ code: 'CANCELLED' });
    const result = await db.withResultTransaction(async tx => {
      Result.unwrap(await new Repository(tx, memory).save([dependent]));
      await assert.rejects(
        sql.begin(async other => {
          await other`SET LOCAL lock_timeout = '100ms'`;
          await other`UPDATE book SET version=2 WHERE id=${id}`;
        }),
        { code: '55P03' },
      );
      return abort;
    });
    assert.equal(result, abort);
    assert.equal(Result.unwrap(await notes.findById(open(dependent).next.id)), null);
    await sql`UPDATE book SET version=2 WHERE id=${id}`;
    assert.deepEqual(await writer.save([dependent]), conflict);
  });

  await t.test('a changed or deleted reference prevents all writes, including legacy paths', async () => {
    const one = await create('Observed');
    const id = open(one).next.id;
    Result.unwrap(await writer.save([one]));
    const two = await attach(id);
    const other = await create('Must roll back');
    await sql`UPDATE book SET version=2 WHERE id=${id}`;
    assert.deepEqual(await writer.save([other, two]), conflict);
    assert.equal(await read(open(other).next.id), null);
    assert.deepEqual(await notes.save(two), conflict);
    assert.deepEqual(await notes.insertMany([two]), conflict);
    await sql`DELETE FROM book WHERE id=${id}`;
    assert.deepEqual(await writer.save([two]), conflict);
  });

  await t.test('a later Result failure rolls back the book and pages and survives intact', async () => {
    const change = await create('Aborted', [{ id: 'aborted', body: 'draft' }]);
    const failure = Result.fail({ code: 'ABORTED' });
    const result = await db.withResultTransaction(async (tx) => {
      Result.unwrap(await repo(tx).save(change));
      return failure;
    });
    assert.equal(result, failure);
    assert.equal(await read(open(change).next.id), null);
    assert.equal((await sql`SELECT id FROM page WHERE id = 'aborted'`).length, 0);
  });

  await t.test('missing and nested transactions cannot leave partial writes', async () => {
    const change = await create('No boundary');
    await assert.rejects(books.save(change), { message: 'MISSING_TRANSACTION' });
    await assert.rejects(
      db.withResultTransaction(async (tx) => {
        Result.unwrap(await repo(tx).save(change));
        return tx.withResultTransaction(() => Result.succeed());
      }),
      { message: 'NESTED_TRANSACTION' },
    );
    assert.equal(await read(open(change).next.id), null);
  });

  await t.test('stale edits and deletes preserve the winning edit and its pages', async () => {
    const original = await create('Draft', [
      { id: 'a', body: 'old' },
      { id: 'b', body: 'remove' },
    ]);
    const id = open(original).next.id;
    Result.unwrap(await db.withResultTransaction((tx) => repo(tx).save(original)));
    const first = await read(id);
    assert.equal(first.version, 1);
    const edit = async (title, pages) =>
      Result.unwrap(await book.update({ input: { id, title, pages }, actor: {} })).persistable;
    const remove = async () =>
      Result.unwrap(await book.delete({ input: { id }, actor: {} })).deletable;
    const pages = [
      { id: 'a', body: 'edited' },
      { id: 'c', body: 'new' },
    ];
    const winner = await edit('Published', pages);
    const stale = await edit('Late', []);
    const staleDelete = await remove();
    await memory.withScope(async () => {
      memory.cacheMany('book', [first]);
      Result.unwrap(await db.withResultTransaction((tx) => repo(tx).save(winner)));
      assert.deepEqual(await db.withResultTransaction((tx) => repo(tx).save(stale)), conflict);
      assert.deepEqual(await books.delete(staleDelete), conflict);
      const latest = await read(id);
      assert.deepEqual(latest, { id, title: 'Published', pages, version: 2 });
      memory.cacheMany('book', [latest]);
      Result.unwrap(await books.delete(await remove()));
      assert.equal(await read(id), null);
    });
  });

  await t.test(
    'a misconfigured rule cannot overwrite data without advancing the version',
    async () => {
      const original = await create('Original');
      const id = open(original).next.id;
      Result.unwrap(await db.withResultTransaction((tx) => repo(tx).save(original)));
      const broken = bind([unchangedVersionRules], { providers });
      const { persistable } = Result.unwrap(
        await broken.book.update({
          input: { id, title: 'Incorrect', pages: [] },
          actor: {},
        }),
      );
      await assert.rejects(books.save(persistable), {
        message: 'book.save',
        cause: new Error('book.version must increase on update'),
      });
      assert.deepEqual(await read(id), { id, title: 'Original', pages: [], version: 1 });
    },
  );

  await t.test('a failed page insert rolls back the book in the caller transaction', async () => {
    const change = await create('Duplicate pages', [
      { id: 'duplicate', body: 'first' },
      { id: 'duplicate', body: 'second' },
    ]);
    await assert.rejects(
      db.withResultTransaction((tx) => repo(tx).save(change)),
      (error) => error.cause?.cause?.constraint_name === 'page_pkey',
    );
    assert.equal(await read(open(change).next.id), null);
  });

  await t.test('bulk creation persists children and maps unique violations', async () => {
    const pages = [{ id: 'd', body: 'preface' }];
    const one = await create('One', pages);
    const two = await create('Two');
    Result.unwrap(await db.withResultTransaction((tx) => repo(tx).insertMany([one, two])));
    const ids = [one, two].map((change) => open(change).next.id);
    const rows = await books.findByIds([...ids, ids[0]]);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.find((row) => row.id === ids[0]).pages, pages);
    assert.deepEqual(
      await db.withResultTransaction(async (tx) => repo(tx).save(await create('Two'))),
      Result.fail({
        step: 'save',
        error: { code: 'TITLE_TAKEN', $constraint: 'book_title_key' },
      }),
    );
  });
});
