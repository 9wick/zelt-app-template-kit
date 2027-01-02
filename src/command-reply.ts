import type { Result } from '@praha/byethrow';
import { response } from '@zeltjs/core';

/** Fields whose name starts with `$` carry server-side detail for logs and never leave the API. */
type PrivateKey = `$${string}`;

/** A structured error without its private fields; distributes over unions of errors. */
type PublicError<E> = E extends object
  ? { readonly [K in keyof E as K extends PrivateKey ? never : K]: E[K] }
  : never;

const isPublicKey = (key: string): boolean => !key.startsWith('$');

const toPublicError = <E extends object>(error: E): PublicError<E> =>
  // Object.fromEntries loses the key types; the filter is exactly the PrivateKey exclusion above.
  Object.fromEntries(Object.entries(error).filter(([key]) => isPublicKey(key))) as PublicError<E>;

/**
 * Every command endpoint answers a usecase result the same way, so the domain's success and
 * failure types reach the client unchanged apart from private fields. Domain failures share one
 * status because clients branch on the domain's own discriminant, `code`.
 */
export const toCommandReply = <T, F extends Result.Failure<object>>(
  result: Result.Success<T> | F,
) =>
  result.type === 'Success'
    ? result.value
    : response().status(422).json(toPublicError<F['error']>(result.error));
