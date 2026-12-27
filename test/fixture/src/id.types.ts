import type * as v from 'valibot';
import { createIdSchemas } from 'zelt-app-template-kit/id';
import { createIdGenerator } from 'zelt-app-template-kit/id/generator';

const prefixes = { book: 'bok_', author: 'aut_' };
const { entityId } = createIdSchemas(prefixes);
const next = createIdGenerator(prefixes);
const book = entityId('book');

type Expect<T extends true> = T;
type Input = v.InferOutput<typeof book.id>;
type Issued = v.InferOutput<typeof book.issued>;
type Existing = v.InferOutput<typeof book.existed>;
type NewBook = ReturnType<typeof next<'book'>>;
type NewAuthor = ReturnType<typeof next<'author'>>;

type Checks = [
  Expect<NewBook extends Issued ? true : false>,
  Expect<NewAuthor extends Input ? false : true>,
  Expect<Input extends Issued ? false : true>,
  Expect<Input extends Existing ? false : true>,
  Expect<NewBook extends Existing ? false : true>,
];
