import type { Persistable } from 'domain-rules';
import type { book, note, BookIdNew, ExistingBook } from './domain';
import type { Result } from '@praha/byethrow';
import type { RepositoryMemory } from './generated/repository-models';
import type { BookRepository, Repository } from './generated/repositories';

type SaveCode = Result.InferFailure<ReturnType<BookRepository['save']>>['error']['code'];

const saveMessages = {
  TITLE_TAKEN: 'Title already in use',
  UNSUPPORTED_ASSERTION: 'Unsupported condition',
  DUPLICATE_WRITE: 'Repeated change',
  CONFLICT: 'Book changed',
} satisfies Record<SaveCode, string>;

export const saveMessage = (code: SaveCode) => saveMessages[code];

export function checkBatch(
  repo: Repository,
  one: Persistable<typeof book>,
  two: Persistable<typeof note>,
  dynamic: readonly (typeof one | typeof two)[],
) {
  repo.save([]);
  repo.save(dynamic);
  const both = repo.save([one, two]);
  const onlyNote = repo.save([two]);
  const titleError: Result.InferFailure<typeof both>['error']['code'] = 'TITLE_TAKEN';
  // @ts-expect-error A note cannot violate the book title constraint.
  const impossible: Result.InferFailure<typeof onlyNote>['error']['code'] = titleError;
  // @ts-expect-error An explicit array is required.
  repo.save();
  // @ts-expect-error A standalone change is not a batch.
  repo.save(one);
  // @ts-expect-error Variadic calls are not supported.
  repo.save(one, two);
  // @ts-expect-error Only registered sealed changes can be saved.
  repo.save([{ id: 'unregistered', version: 1 }]);
}

export function checkMemory(memory: RepositoryMemory, id: BookIdNew, existing: ExistingBook) {
  memory.cacheMany('book', [existing]);
  // @ts-expect-error An issued ID alone cannot establish existence through the cache.
  memory.cacheMany('book', [{ ...existing, id }]);

  const hit: Readonly<ExistingBook> | undefined = memory.findBy('book', { id });
  const staged: Readonly<ExistingBook> | undefined = memory.staged('book')?.get(id);
  if (staged) {
    // @ts-expect-error A lookup does not issue a new ID.
    const issued: BookIdNew = staged.id;
  }
  // @ts-expect-error The lookup does not promote the caller's ID.
  const promoted: ExistingBook['id'] = id;
  return { hit, staged };
}
