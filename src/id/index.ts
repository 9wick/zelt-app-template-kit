import * as v from 'valibot';
import { idDigits, idFormat } from './format.js';

export { idDigits };

export const createIdSchemas = <Model extends string>(prefixes: Readonly<Record<Model, string>>) => {
  const starts = Object.values<string>(prefixes).map(prefix => idFormat(prefix).start);
  for (const [index, start] of starts.entries()) {
    const overlap = starts.find((other, i) =>
      i !== index && other.startsWith(start) && /^[0-9a-z]*$/.test(other.slice(start.length))
    );
    if (overlap) throw new RangeError(`Overlapping ID starts: "${start}" and "${overlap}"`);
  }

  const idPattern = (model: Model) => {
    const { start, bodyLength } = idFormat(prefixes[model]);
    const escaped = start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return `^${escaped}[0-9a-z]{${bodyLength}}$`;
  };

  const entityId = <M extends Model>(model: M) => {
    const id = v.pipe(v.string(), v.regex(new RegExp(idPattern(model))), v.brand(model));
    const issued = v.pipe(id, v.brand('new'));
    const existed = v.pipe(id, v.brand('existed'));
    return { id, issued, existed, assigned: v.union([issued, existed]) };
  };

  return { idPattern, entityId };
};
