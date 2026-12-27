import { Result } from '@praha/byethrow';

export async function withResultTransaction<Args extends unknown[], T, E>(
  transaction: <R>(run: (...args: Args) => Promise<R>) => Promise<R>,
  run: (...args: Args) => Result.ResultMaybeAsync<T, E>,
): Result.ResultAsync<T, E> {
  // Only this invocation may recover its own rollback signal.
  class ResultRollback extends Error {
    constructor(readonly failure: Result.Failure<E>) {
      super('ResultRollback');
    }
  }

  try {
    return await transaction(async (...args) => {
      const result = await run(...args);
      if (Result.isFailure(result)) throw new ResultRollback(result);
      return result;
    });
  } catch (error) {
    if (error instanceof ResultRollback) return error.failure;
    throw error;
  }
}

type TransactionPanic = new (detail: { kind: 'MISSING_TRANSACTION' | 'NESTED_TRANSACTION' }) => Error;

export function requireTransaction<Client extends object>(
  client: Client,
  root: Client,
  Panic: TransactionPanic,
): Client {
  if (client === root) throw new Panic({ kind: 'MISSING_TRANSACTION' });
  return client;
}

export function rejectNestedTransaction<Client extends object>(
  client: Client,
  root: Client,
  Panic: TransactionPanic,
): void {
  if (client !== root) throw new Panic({ kind: 'NESTED_TRANSACTION' });
}
