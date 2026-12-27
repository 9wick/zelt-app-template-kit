import { Result } from '@praha/byethrow';
import {
  always,
  domainDefinitionKit,
  modelRules,
  port,
  rule,
  ruleset,
  type Persisted,
} from 'domain-rules';
import * as v from 'valibot';
import { advanceVersion, VersionSchema } from 'zelt-app-template-kit/version';

const value = v.object({
  title: v.string(),
  pages: v.array(v.object({ id: v.string(), body: v.string() })),
});
export const book = domainDefinitionKit().model({
  name: 'book',
  schema: {
    key: v.object({ id: v.optional(v.string()) }),
    value,
    persisted: v.object({ ...value.entries, id: v.string(), version: VersionSchema }),
  },
});
export type Book = Persisted<typeof book>;
export type ExistingBook = Book;
export type BookId = string;
export type BookIdNew = string;

export const findBook = port('findBook').of<(id: string) => Book | null, never>();
const assignId = rule(book.onSave, {
  id: 'assignId',
  description: 'Assign a book ID on creation',
  when: always,
  check: ({ pre }) => Result.succeed({ next: { id: pre?.id ?? crypto.randomUUID() } }),
});
const available = rule(book.onSave, {
  id: 'available',
  description: 'Reserve the title Catalog',
  when: always,
  check: ({ next }) =>
    next.title === 'Catalog' ? Result.fail({ code: 'TITLE_TAKEN' }) : Result.succeed(),
});
const loaded = modelRules(book).load({
  requires: { findBook },
  fetch: async ({ input }, { findBook }) => {
    const result = await findBook(input.id);
    if (Result.isFailure(result)) return result;
    return result.value ? Result.succeed(result.value) : Result.fail({ code: 'NOT_FOUND' });
  },
});
export const bookRules = loaded
  .save(ruleset(assignId).add(available).add(rule(book.onSave, advanceVersion)))
  .delete(
    ruleset(
      rule(book.onDelete, {
        id: 'allowDelete',
        description: 'Allow deletion',
        when: always,
        check: () => Result.succeed(),
      }),
    ),
  );

export const unchangedVersionRules = loaded.save(
  ruleset(assignId).add(
    rule(book.onSave, {
      ...advanceVersion,
      check: ({ pre }) => Result.succeed({ next: { version: pre?.version ?? 1 } }),
    }),
  ),
);
