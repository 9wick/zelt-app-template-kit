import type { Result } from '@praha/byethrow';
import type { LifecycleManager } from '@zeltjs/core';
import { DatabaseService } from '@zeltjs/db';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { rejectNestedTransaction, requireTransaction, withResultTransaction } from 'zelt-app-template-kit/db';
import { Panic } from '../../shared/server-error';
import type * as schema from './schema';

type Database = PostgresJsDatabase<typeof schema>;

export class DrizzleService extends DatabaseService<Database> {
  constructor(lifecycle: LifecycleManager, private readonly root: Database) {
    super(lifecycle);
  }

  async setup() {
    return { client: this.root };
  }

  async shutdown() {}

  transaction<T>(client: Database, run: (tx: Database) => Promise<T>) {
    rejectNestedTransaction(client, this.ready.client, Panic);
    return client.transaction(run);
  }

  get transactionClient() {
    return requireTransaction(this.client, this.ready.client, Panic);
  }

  withResultTransaction<T, E>(run: () => Result.ResultMaybeAsync<T, E>) {
    return withResultTransaction((fn) => this.withTransaction(fn), run);
  }
}
