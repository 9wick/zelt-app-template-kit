import * as v from 'valibot';
import { idDigits, idStart } from './format.js';

export { idDigits };

const length = idDigits.timestamp + idDigits.counter + idDigits.random;

export const createIdSchemas = <Model extends string>(prefixes: Readonly<Record<Model, string>>) => {
  const idPattern = (model: Model) => {
    const start = idStart(prefixes[model]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return `^${start}[0-9a-z]{${length}}$`;
  };

  const entityId = <M extends Model>(model: M) => {
    const id = v.pipe(v.string(), v.regex(new RegExp(idPattern(model))), v.brand(model));
    const issued = v.pipe(id, v.brand('new'));
    const existed = v.pipe(id, v.brand('existed'));
    return { id, issued, existed, assigned: v.union([issued, existed]) };
  };

  return { idPattern, entityId };
};
