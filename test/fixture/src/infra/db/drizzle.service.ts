import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

export class DrizzleService {
  constructor(readonly client: PostgresJsDatabase) {}
  get transactionClient() {
    return this.client;
  }
}
