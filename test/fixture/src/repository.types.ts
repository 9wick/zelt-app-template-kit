import type { Result } from '@praha/byethrow';
import type { BookRepository } from './generated/repositories';

type SaveCode = Result.InferFailure<ReturnType<BookRepository['save']>>['error']['code'];

const saveMessages = {
  TITLE_TAKEN: 'Title already in use',
  CONFLICT: 'Book changed',
} satisfies Record<SaveCode, string>;

export const saveMessage = (code: SaveCode) => saveMessages[code];
