import { randomInt } from 'node:crypto';
import * as v from 'valibot';
import { idDigits, idFormat, sequenceLength } from './format.js';
import { createIdSchemas } from './index.js';

const slotsPerMs = 36n ** BigInt(idDigits.counter);

export const createIdGenerator = <Model extends string>(prefixes: Readonly<Record<Model, string>>) => {
  const { entityId } = createIdSchemas(prefixes);
  let last = -1n;

  return <M extends Model>(model: M) => {
    // Carry into the timestamp on overflow and preserve order if the clock moves back.
    const first = BigInt(Date.now()) * slotsPerMs;
    last = first > last ? first : last + 1n;
    const sequence = last.toString(36).padStart(sequenceLength, '0');
    const { start, randomLength } = idFormat(prefixes[model]);
    const random = Array.from({ length: randomLength }, () => randomInt(36).toString(36)).join('');
    return v.parse(entityId(model).issued, start + sequence + random);
  };
};
