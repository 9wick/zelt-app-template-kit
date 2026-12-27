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
import { entityId } from './id';

const ids = entityId('book');
const value = v.object({
  title: v.string(),
  pages: v.array(v.object({ id: v.string(), body: v.string() })),
});
export const book = domainDefinitionKit().model({
  name: 'book',
  schema: {
    key: v.object({ id: v.optional(ids.id) }),
    value,
    persisted: v.object({ ...value.entries, id: ids.assigned, version: VersionSchema }),
  },
});
export type Book = Persisted<typeof book>;
export type ExistingBook = Omit<Book, 'id'> & { id: v.InferOutput<typeof ids.existed> };
export type BookId = v.InferOutput<typeof ids.id>;
export type BookIdNew = v.InferOutput<typeof ids.issued>;

export const findBook = port('findBook').of<(id: BookId) => ExistingBook | null, never>();
export const newBookId = port('newBookId').of<() => BookIdNew, never>();
const assignId = rule(book.onSave, {
  id: 'assignId',
  description: 'Assign a book ID on creation',
  when: always,
  requires: { newBookId },
  check: async ({ pre }, { newBookId }) => {
    if (pre !== null) return Result.succeed({ next: { id: pre.id } });
    const id = await newBookId();
    if (Result.isFailure(id)) return id;
    return Result.succeed({ next: { id: id.value } satisfies Pick<Book, 'id'> });
  },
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
  .save(ruleset(assignId).add(rule(book.onSave, advanceVersion)))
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
