import * as v from 'valibot';

export const entityId = (_model: 'book') => ({ existed: v.string() });
