import { Result } from '@praha/byethrow';
import { always } from 'domain-rules';
import * as v from 'valibot';

export const VersionSchema = v.pipe(v.number(), v.integer(), v.minValue(1));

export const advanceVersion = {
  id: 'advanceVersion',
  description: '保存のたびにバージョンを1つ進める',
  when: always as typeof always,
  check: ({ pre }: { readonly pre: { readonly version: number } | null }) =>
    Result.succeed({ next: { version: (pre?.version ?? 0) + 1 } }),
} as const;
