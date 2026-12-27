import { createIdSchemas } from 'zelt-app-template-kit/id';

export const idPrefix = { book: 'bok_' } as const;
export const { entityId } = createIdSchemas(idPrefix);
