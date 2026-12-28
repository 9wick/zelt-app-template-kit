import type { BookId } from '../../domain';
import 'zelt-app-template-kit/repository/metadata';
import { integer, pgTable, text } from 'drizzle-orm/pg-core';

export const books = pgTable('book', {
  id: text().primaryKey(),
  title: text().notNull(),
  version: integer().notNull(),
}).meta({ repository: true, constraintErrors: { book_title_key: 'TITLE_TAKEN' } });

export const pages = pgTable('page', {
  id: text().primaryKey(),
  bookId: text('book_id')
    .notNull()
    .references(() => books.id, { onDelete: 'cascade' })
    .meta({ repositoryChild: { field: 'pages', select: 'row' } }),
  body: text().notNull(),
});

export const notes = pgTable('note', {
  id: text().primaryKey(),
  bookId: text('book_id').$type<BookId>().notNull().references(() => books.id),
  version: integer().notNull(),
}).meta({ repository: true });
