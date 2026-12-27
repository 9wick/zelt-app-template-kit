import { isDeepStrictEqual } from 'node:util';
import { getMeta } from 'drizzle-metadata';
import { and, eq, getTableColumns, or, sql } from 'drizzle-orm';
import type { PgColumn, PgTable, PgInsertValue, PgUpdateSetSource } from 'drizzle-orm/pg-core';

import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type {} from '../metadata/index.js';

type Database = Pick<PostgresJsDatabase, 'insert' | 'update' | 'delete'>;

type Key<T extends PgTable> = keyof T['$inferSelect'] & keyof PgInsertValue<T> & string;

export function childTable<T extends PgTable, Owner extends Key<T>, Item>(
  table: T,
  owner: Owner,
  keys: readonly Key<T>[],
  read: (row: T['$inferSelect']) => NoInfer<Item>,
  write: (parentId: T['$inferSelect'][Owner], item: Item) => PgInsertValue<T>,
) {
  type Row = PgInsertValue<T>;
  const columns = getTableColumns(table);
  const entries = Object.entries(columns);
  const immutable = new Set<string>([
    owner,
    ...keys,
    ...entries.filter(([, col]) => getMeta(col)?.repositoryInsertOnly).map(([key]) => key),
  ]);
  const order = keys.map((key) => columns[key]!);
  const identity = (row: Row) =>
    JSON.stringify(
      keys.map((key) => row[key]),
      (_, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    );
  const rowKeys = keys.filter((key) => key !== owner);
  const matches = (row: Row) => and(...rowKeys.map((key) => eq(columns[key]!, row[key])));
  const batchSize = Math.max(1, Math.floor(30000 / entries.length));

  // Aggregate each child separately so sibling collections share a snapshot without a cross product.
  function select(parent: PgColumn) {
    const fields = entries.map(([, col]) =>
      col.dataType === 'bigint' || col.columnType === 'PgNumeric' ? sql`${col}::text` : sql`${col}`,
    );
    return sql`(
      select coalesce(json_agg(json_build_array(${sql.join(fields, sql`, `)}) order by ${sql.join(order, sql`, `)}), '[]')
      from ${table}
      where ${columns[owner]} = ${parent.table}.${sql.identifier(parent.name)}
    )`.mapWith((rows: unknown[][]) =>
      rows.map((values) => {
        const row = Object.fromEntries(
          entries.map(([key, col], i) => [
            key,
            values[i] === null ? null : col.mapFromDriverValue(values[i]),
          ]),
        );
        return read(row);
      }),
    );
  }

  async function insert(client: Database, rows: Row[]) {
    for (let i = 0; i < rows.length; i += batchSize)
      await client.insert(table).values(rows.slice(i, i + batchSize));
  }

  async function sync(
    client: Database,
    parentId: T['$inferSelect'][Owner],
    previous: readonly Item[],
    next: readonly Item[],
  ) {
    const remaining = new Map(
      previous.map((item) => {
        const row = write(parentId, item);
        return [identity(row), row];
      }),
    );
    const added: Row[] = [];
    const changed: { row: Row; updates: PgUpdateSetSource<T> }[] = [];
    for (const item of next) {
      const row = write(parentId, item);
      const key = identity(row);
      const before = remaining.get(key);
      if (!before) added.push(row);
      else {
        const original: Record<string, unknown> = before;
        const updates = Object.entries(row).filter(
          ([name, val]) => !immutable.has(name) && !isDeepStrictEqual(original[name], val),
        );
        if (updates.length)
          changed.push({ row, updates: Object.fromEntries(updates) as PgUpdateSetSource<T> });
      }
      remaining.delete(key);
    }
    const owned = eq(columns[owner]!, parentId);
    if (remaining.size)
      await client.delete(table).where(and(owned, or(...Array.from(remaining.values(), matches))));
    for (const { row, updates } of changed) {
      await client
        .update(table)
        .set(updates)
        .where(and(owned, matches(row)));
    }
    await insert(client, added);
  }
  return { select, sync, insert, write };
}
