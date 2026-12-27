import type { Result } from '@praha/byethrow';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { rejectNestedTransaction, requireTransaction, withResultTransaction } from 'zelt-app-template-kit/db';
import { Panic } from '../../shared/server-error';

export class DrizzleService {
  constructor(
    readonly client: PostgresJsDatabase,
    private readonly root = client,
  ) {}

  get transactionClient() {
    return requireTransaction(this.client, this.root, Panic);
  }

  async withResultTransaction<T, E>(
    run: (service: DrizzleService) => Result.ResultMaybeAsync<T, E>,
  ): Result.ResultAsync<T, E> {
    rejectNestedTransaction(this.client, this.root, Panic);
    return withResultTransaction(
      (fn) => this.client.transaction((tx) => fn(new DrizzleService(tx, this.root))),
      run,
    );
  }
}
