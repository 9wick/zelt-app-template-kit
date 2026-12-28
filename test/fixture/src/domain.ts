import { Result } from '@praha/byethrow';
import {
  always,
  assertUnchanged,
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

const noteIds = entityId('note');
const noteValue = v.object({ bookId: ids.id });
export const note = domainDefinitionKit().model({
  name: 'note',
  schema: {
    key: v.object({ id: v.optional(noteIds.id) }),
    value: noteValue,
    persisted: v.object({ ...noteValue.entries, id: noteIds.assigned, version: VersionSchema }),
  },
});
export type Note = Persisted<typeof note>;
export type ExistingNote = Omit<Note, 'id'> & { id: v.InferOutput<typeof noteIds.existed> };
export type NoteId = v.InferOutput<typeof noteIds.id>;
export type NoteIdNew = v.InferOutput<typeof noteIds.issued>;
export const newNoteId = port('newNoteId').of<() => NoteIdNew, never>();
export const noteRules = modelRules(note).save(
  ruleset(rule(note.onSave, {
    id: 'reference',
    description: 'Attach the note to the observed book',
    when: always,
    requires: { findBook: assertUnchanged(findBook), newNoteId },
    check: async ({ next }, { findBook, newNoteId }) => {
      const found = Result.unwrap(await findBook(next.bookId));
      if (!found) return Result.fail({ code: 'NOT_FOUND' } as const);
      return Result.succeed({ next: { id: Result.unwrap(await newNoteId()) } });
    },
  })).add(rule(note.onSave, advanceVersion)),
);
