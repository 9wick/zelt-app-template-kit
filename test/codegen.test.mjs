import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { integer, pgTable, text } from 'drizzle-orm/pg-core';
import 'zelt-app-template-kit/repository/metadata';
import { repositoryPlugin } from 'zelt-app-template-kit/codegen';

async function output(t) {
  await mkdir('.tmp', { recursive: true });
  const cwd = await mkdtemp(resolve('.tmp', 'codegen-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const files = new Set();
  return { cwd, files, registerGeneratedFile: (path) => files.add(path) };
}

test('generates repositories and memory for the selected aggregates only', async (t) => {
  const books = pgTable('library_book', {
    id: text().primaryKey(),
    version: integer().notNull(),
  }).meta({ repository: true });
  const authors = pgTable('author', { id: text().primaryKey() });
  const tags = pgTable('tag', {
    bookId: text()
      .notNull()
      .references(() => books.id)
      .meta({ repositoryChild: { field: 'tags', select: { column: 'label' } } }),
    label: text().primaryKey(),
  });
  const context = await output(t);
  await repositoryPlugin({ schema: { books, authors, tags } }).preBuild(context);
  const read = async (name) => {
    const path = resolve(context.cwd, 'src/generated', name);
    assert.ok(context.files.has(path));
    return readFile(path, 'utf8');
  };
  const repositories = await read('repositories.ts');
  assert.match(repositories, /export class LibraryBookRepository/);
  assert.match(repositories, /delete\(change: Deletable<typeof Domain.libraryBook>\)/);
  assert.doesNotMatch(repositories, /class (Author|Tag)Repository/);
  const memory = await read('repository-models.ts');
  assert.match(memory, /export class RepositoryMemory/);
  assert.match(memory, /libraryBook: typeof Domain.libraryBook/);
});

test('rejects a nullable version before emitting any files', async (t) => {
  const books = pgTable('book', { id: text().primaryKey(), version: integer() }).meta({
    repository: true,
  });
  const context = await output(t);
  await assert.rejects(
    repositoryPlugin({ schema: { books } }).preBuild(context),
    /books.*non-null numeric version/,
  );
  assert.equal(context.files.size, 0);
});
