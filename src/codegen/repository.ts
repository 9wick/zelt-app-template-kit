import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ZeltPlugin } from '@zeltjs/cli';
import { getMeta } from 'drizzle-metadata';
import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';

import type { RepositoryChild } from '../repository/metadata.js';

function describeChild(table: PgTable, binding: string) {
  const columns = Object.entries(getTableColumns(table));
  const owners = columns.flatMap(([owner, column]) => {
    const mapping = getMeta(column)?.repositoryChild;
    return mapping ? [{ owner, column, mapping }] : [];
  });
  const ownerEntry = owners[0];
  if (!ownerEntry) return [];
  const { owner, column, mapping } = ownerEntry;
  const { field } = mapping;
  const { foreignKeys, primaryKeys, uniqueConstraints } = getTableConfig(table);
  const ref = foreignKeys
    .map((fk) => fk.reference())
    .find((fk) => fk.columns.length === 1 && fk.columns[0] === column);
  if (
    owners.length !== 1 ||
    !ref ||
    !column.notNull ||
    !getMeta(ref.foreignTable)?.repository ||
    ref.foreignColumns[0] !== getTableColumns(ref.foreignTable)['id'] ||
    getMeta(table)?.repository ||
    !/^[a-z][a-zA-Z0-9]*$/.test(field)
  ) {
    throw new Error(`${binding}.${owner} must reference one repository parent by id`);
  }
  const primary =
    primaryKeys[0]?.columns ?? columns.map(([, col]) => col).filter((col) => col.primary);
  const keys = primary.map((col) => {
    const entry = columns.find(([, c]) => c.name === col.name);
    if (!entry) throw new Error(`Unknown child primary key ${binding}.${col.name}`);
    return entry[0];
  });
  if (!keys.length) throw new Error(`${binding} needs a primary key for child updates`);
  const fields = describeFields(table, binding, owner);
  const projection = childProjection(binding, mapping, fields);
  return [
    {
      parent: ref.foreignTable,
      binding,
      owner,
      field,
      keys,
      projection,
      one:
        (keys.length === 1 && keys[0] === owner) ||
        column.isUnique ||
        uniqueConstraints.some(
          ({ columns }) => columns.length === 1 && columns[0]?.name === column.name,
        ),
      constraintErrors: getMeta(table)?.constraintErrors,
    },
  ];
}

function childProjection(
  binding: string,
  { field, select }: RepositoryChild,
  fields: ReturnType<typeof describeFields>,
) {
  if (select === 'row') {
    return {
      read: `({ ${fields.map((f) => f.read).join(', ')} })`,
      write: fields.map((f) => `${f.key}: ${f.encode('item.' + f.key)}`).join(', '),
    };
  }
  const [column] = fields;
  if (!column || fields.length !== 1 || column.key !== select?.column) {
    throw new Error(`${binding}.${field} must select 'row' or its only mapped column`);
  }
  return { read: column.readValue, write: `${column.key}: ${column.encode('item')}` };
}

type Child = ReturnType<typeof describeChild>[number];

function childMapping(child: Child, type: string) {
  const { binding, owner, field, keys, projection, one } = child;
  const itemType = one
    ? `NonNullable<Domain.${type}['${field}']>`
    : `Domain.${type}['${field}'][number]`;
  return `const ${binding}Child = childTable(schema.${binding}, '${owner}', ${JSON.stringify(keys)},
    row => ${projection.read},
    (parentId, item: ${itemType}) => ({ ${owner}: parentId, ${projection.write} }),
  );`;
}

function syncChild(child: Child) {
  const previous = child.one
    ? `pre?.${child.field} == null ? [] : [pre.${child.field}]`
    : `pre?.${child.field} ?? []`;
  return `await ${child.binding}Child.sync(client, next.id, ${previous}, ${items(child, 'next')});`;
}

function insertChildren(child: Child) {
  const name = `${child.binding}Child`;
  return `await ${name}.insert(client, models.flatMap(model =>
        (${items(child, 'model')}).map(item => ${name}.write(model.id, item))));`;
}

function items(child: Child, model: string) {
  const field = `${model}.${child.field}`;
  return child.one ? `${field} == null ? [] : [${field}]` : field;
}

function describeFields(table: PgTable, binding: string, excluded: string) {
  return Object.entries(getTableColumns(table))
    .filter(([key]) => ![excluded, 'createdAt', 'updatedAt'].includes(key))
    .map(([key, column]) => {
      const meta = getMeta(column);
      const millis = meta?.repositoryCodec === 'epochMillis';
      if (millis && (column.dataType !== 'date' || !column.notNull)) {
        throw new Error(`${binding}.${key} requires a non-null Date for epochMillis`);
      }
      const readValue = `row.${key}${millis ? '.getTime()' : ''}`;
      const encode = (expr: string) => (millis ? `new Date(${expr})` : expr);
      return {
        key,
        readValue,
        encode,
        read: `${key}: ${readValue}`,
        write: `${key}: ${encode('next.' + key)}`,
        insertOnly: meta?.repositoryInsertOnly,
      };
    });
}

function describeTable(table: PgTable, binding: string, children: readonly Child[]) {
  const name = getTableName(table).replace(/_([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
  const columns = getTableColumns(table);
  if (
    !/^[a-z][a-zA-Z0-9]*$/.test(name) ||
    !columns['id']?.primary ||
    columns['version']?.dataType !== 'number' ||
    !columns['version'].notNull ||
    getMeta(columns['version'])?.repositoryInsertOnly
  ) {
    throw new Error(
      `Repository ${binding} requires a model name, primary id and writable, non-null numeric version`,
    );
  }
  const fields = describeFields(table, binding, 'id');
  const keys = new Set(Object.keys(columns));
  const constraintErrors = { ...getMeta(table)?.constraintErrors };
  for (const child of children) {
    if (keys.has(child.field))
      throw new Error(`Duplicate repository field ${binding}.${child.field}`);
    keys.add(child.field);
    for (const [constraint, code] of Object.entries(child.constraintErrors ?? {})) {
      if (Object.hasOwn(constraintErrors, constraint))
        throw new Error(`Duplicate constraint mapping ${binding}.${constraint}`);
      constraintErrors[constraint] = code;
    }
  }
  return {
    binding,
    children,
    name,
    type: name.charAt(0).toUpperCase() + name.slice(1),
    fields,
    constraintErrors,
  };
}

type Model = ReturnType<typeof describeTable>;

type Target = 'pg-rls' | 'pg';

function repository({ binding, name, type, fields, children, constraintErrors }: Model, target: Target) {
  const scopedReads = target === 'pg-rls';
  const table = `schema.${binding}`;
  const selections = [
    ...fields.map((f) => `${f.key}: ${table}.${f.key}`),
    ...children.map((c) => `${c.field}: ${c.binding}Child.select(${table}.id)`),
  ];
  const reads = [
    ...fields.map((f) => f.read),
    ...children.map((c) => `${c.field}: row.${c.field}${c.one ? '[0] ?? null' : ''}`),
  ];
  const update = fields.filter((f) => !f.insertOnly).map((f) => f.write);
  const insert = fields.filter((f) => f.insertOnly).map((f) => f.write);
  const hasConstraints = Object.keys(constraintErrors).length > 0;
  const constraintError = hasConstraints
    ? `Result.InferFailure<typeof ${name}SaveFailure>`
    : 'never';
  const failure = hasConstraints
    ? `return constraintFailure(error, operation, ${JSON.stringify(constraintErrors)});`
    : `throw toServerError(error, operation);`;
  return `
${children.map((child) => childMapping(child, type)).join('\n')}
const ${name}Ids = entityId('${name}');
const ${name}SaveFailure = (error: unknown, operation = '${name}.save') => { ${failure} };
const ${name}Values = (next: Domain.${type}) => ({ ${update.join(', ')} });
const ${name}Insert = (next: Domain.${type}) => ({
  ${['id: next.id', `...${name}Values(next)`, ...insert].join(', ')}
});

@Injectable()
export class ${type}Repository {
  constructor(
    private readonly ids = inject(IdService),
    private readonly db: { readonly transactionClient: Client${scopedReads ? '' : "; readonly client: Pick<Client, 'select'>"} } = inject(DrizzleService),
    private readonly memory = inject(RepositoryMemory),
  ) {}

  newId(): Result.Result<Domain.${type}IdNew, never> {
    ${scopedReads ? 'void this.db.transactionClient;\n    ' : ''}return Result.succeed(this.ids.next('${name}'));
  }

  async findById(id: Domain.${type}Id): Result.ResultAsync<Domain.Existing${type} | null, never> {
    const [row] = await this.findByIds([id]);
    return Result.succeed(row ?? null);
  }

  async findByIds(ids: readonly Domain.${type}Id[]): Promise<readonly Domain.Existing${type}[]> {
    const client = this.db.${scopedReads ? 'transactionClient' : 'client'};
    const found: Domain.Existing${type}[] = [];
    const missing: Domain.${type}Id[] = [];
    for (const id of new Set(ids)) {
      const hit = this.memory.findBy('${name}', { id });
      if (hit) found.push({ ...hit });
      else missing.push(id);
    }
    if (missing.length) {
      const rows = await client.select({
        id: ${table}.id, ${selections.join(', ')}
      }).from(${table}).where(inArray(${table}.id, missing));
      for (const row of rows) {
        found.push({ id: v.parse(${name}Ids.existed, row.id), ${reads.join(', ')} });
      }
    }
    return found;
  }

  async save(change: Persistable<typeof Domain.${name}>): Result.ResultAsync<void, ConditionFailure | ${constraintError}> {
    const client = this.db.transactionClient;
    const entry = prepare${type}(change);
    return execute<ConditionFailure | ${constraintError}>(client, this.memory, [entry],
      () => write${type}(client, entry));
  }

  async delete(change: Deletable<typeof Domain.${name}>): Result.ResultAsync<void, ConditionFailure | ${constraintError}> {
    const client = this.db.transactionClient;
    const { pre, assertions } = open(change);
    return execute<ConditionFailure | ${constraintError}>(client, this.memory, [{ pre, assertions }], async () => {
      try {
        const result = await client.delete(${table})
          .where(and(eq(${table}.id, pre.id), eq(${table}.version, pre.version)));
        if (!result.count) return Result.fail(versionConflict);
        return Result.succeed();
      } catch (error) {
        return ${name}SaveFailure(error, '${name}.delete');
      }
    });
  }

  async insertMany(changes: readonly Persistable<typeof Domain.${name}, 'create'>[]) {
    const client = this.db.transactionClient;
    if (!changes.length) return Result.succeed();
    const entries = changes.map(prepare${type});
    if (entries.some(entry => entry.assertions.length)) {
      return execute<ConditionFailure | ${constraintError}, typeof entries[number]>(
        client, this.memory, entries, entry => write${type}(client, entry));
    }
    return writeBatch<ConditionFailure | ${constraintError}>(this.memory, entries, async () => {
      const models = entries.map(entry => entry.next);
      try {
        await client.insert(${table}).values(models.map(${name}Insert));
        ${children.map(insertChildren).join('\n      ')}
        return Result.succeed();
      } catch (error) {
        return ${name}SaveFailure(error);
      }
    });
  }
}

function prepare${type}(source: Persistable<typeof Domain.${name}>) {
  const { pre, next, assertions } = open(source);
  if (pre !== null && !(next.version > pre.version)) {
    throw toServerError(new Error('${name}.version must increase on update'), '${name}.save');
  }
  return { pre, next, assertions };
}

async function write${type}(client: Client, { pre, next }: ReturnType<typeof prepare${type}>) {
  try {
    if (pre === null) {
      await client.insert(${table}).values(${name}Insert(next));
    } else {
      const result = await client.update(${table}).set(${name}Values(next))
        .where(and(eq(${table}.id, next.id), eq(${table}.version, pre.version)));
      if (!result.count) return Result.fail(versionConflict);
    }
    ${children.map(syncChild).join('\n      ')}
    return Result.succeed();
  } catch (error) {
    return ${name}SaveFailure(error);
  }
}
`;
}

export function repositoryPlugin({
  schema,
  target = 'pg-rls',
}: {
  schema: Record<string, unknown>;
  target?: Target;
}): ZeltPlugin {
  if (target !== 'pg-rls' && target !== 'pg') {
    throw new Error(`Unsupported repository target: ${target}`);
  }
  return {
    name: 'drizzle-repository',
    async preBuild(context) {
      const tables = Object.entries(schema).flatMap(([binding, table]) =>
        is(table, PgTable) ? [{ binding, table }] : [],
      );
      const children = tables.flatMap(({ binding, table }) => describeChild(table, binding));
      for (const child of children) {
        if (!tables.some(({ table }) => table === child.parent))
          throw new Error(`Missing repository parent for ${child.binding}`);
      }
      const models = tables
        .filter(({ table }) => getMeta(table)?.repository)
        .map(({ binding, table }) =>
          describeTable(
            table,
            binding,
            children.filter((child) => child.parent === table),
          ),
        );
      const out = resolve(context.cwd, 'src/generated');
      await mkdir(out, { recursive: true });
      async function emit(file: string, body: string) {
        const path = resolve(out, file);
        context.registerGeneratedFile(path);
        await writeFile(
          path,
          `// Generated by zelt build. Do not edit.\nimport type * as Domain from '@app/domain';\n${body}`,
        );
      }
      await emit(
        'repository-models.ts',
        `
import { Injectable } from '@zeltjs/core';
import { entityId } from '@app/domain/id';
import { open, type Persistable } from 'domain-rules';
import * as v from 'valibot';
import { createRepositoryMemory } from 'zelt-app-template-kit/memory';
import { Panic } from '../shared/server-error';

export type Models = { ${models.map((m) => `${m.name}: typeof Domain.${m.name}`).join('; ')} };
export type Keys = { ${models.map((m) => `${m.name}: Domain.${m.type}Id`).join('; ')} };
type ExistingRows = { ${models.map(m => `${m.name}: Readonly<Domain.Existing${m.type}>`).join('; ')} };
export type Change = { [K in keyof Models]: Persistable<Models[K]> }[keyof Models];
type Row = { readonly id: string; readonly version: number };
export function openChange(change: Change) {
  return open<{ pre: Row | null; next: Row }, { value: object }>(change);
}
const ids = { ${models.map(m => `${m.name}: entityId('${m.name}').id`).join(', ')} };
export function modelFor(id: string) {
  ${models.map(m => `if (v.is(ids.${m.name}, id)) return '${m.name}' as const;`).join('\n  ')}
  return undefined;
}
const createIndexes = () => ({ ${models.map((m) => `${m.name}: new Map<Domain.${m.type}Id, Domain.${m.type}>()`).join(', ')} });
@Injectable()
export class RepositoryMemory {
  private readonly memory = createRepositoryMemory<Models, Keys>(createIndexes, Panic);
  readonly withScope = this.memory.withScope;
  stage(change: Change): ReturnType<typeof this.memory.stage>;
  stage<K extends keyof Models>(model: K, change: Persistable<Models[NoInfer<K>]>): ReturnType<typeof this.memory.stage>;
  stage(...args: [Change] | [keyof Models, Change]) {
    const change = args.length === 1 ? args[0] : args[1];
    const model = modelFor(openChange(change).next.id);
    if (!model || (args.length === 2 && args[0] !== model)) throw new Panic({ kind: 'INVALID_MODEL' });
    return this.memory.stage(model, change);
  }
  readonly cacheMany: <K extends keyof Models>(model: K, rows: readonly ExistingRows[NoInfer<K>][]) => void = this.memory.cacheMany;

  // Staging establishes existence in this scope without changing the original write.
  readonly findBy = this.memory.findBy as <K extends keyof Models>(
    model: K, key: { id: Keys[NoInfer<K>] },
  ) => ExistingRows[K] | undefined;
  readonly staged = this.memory.staged as <K extends keyof Models>(
    model: K,
  ) => ReadonlyMap<Keys[K], ExistingRows[K]> | undefined;
  readonly invalidate = this.memory.invalidate;
}
`,
      );
      await emit(
        'repositories.ts',
        `
import { entityId } from '@app/domain/id';
import { Result } from '@praha/byethrow';
import { Injectable, inject } from '@zeltjs/core';
import { open, type Deletable, type Persistable } from 'domain-rules';
import { and, eq, inArray } from 'drizzle-orm';
import * as v from 'valibot';
import { toServerError, violatedConstraint } from '../infra/db/database-error';
import { DrizzleService } from '../infra/db/drizzle.service';
import * as schema from '../infra/db/schema';
import { IdService } from '../infra/id.service';
import { childTable, createConstraintFailure, versionConflict, versionConditions, type ConditionFailure } from 'zelt-app-template-kit/repository';
import { RepositoryMemory, modelFor, openChange, type Change } from './repository-models';
const constraintFailure = createConstraintFailure({ toServerError, violatedConstraint });
${models.map(model => repository(model, target)).join('\n')}
${models.length ? commonRepository(models) : ''}`,
      );
      return undefined;
    },
  };
}

function commonRepository(models: Model[]) {
  return `
type Client = Pick<DrizzleService['transactionClient'], 'select' | 'insert' | 'update' | 'delete'>;
type Entry = Parameters<typeof versionConditions>[0];
type SaveError<C> = ConditionFailure ${models.filter(m => Object.keys(m.constraintErrors).length).map(({name}) =>
  `| (C extends Persistable<typeof Domain.${name}> ? Result.InferFailure<typeof ${name}SaveFailure> : never)`).join('\n  ')};

function execute<E, T extends Entry = Entry>(
  client: Client, memory: RepositoryMemory, entries: readonly T[],
  write: (entry: T) => Result.ResultAsync<void, E>,
): Result.ResultAsync<void, E | ConditionFailure> {
  return writeBatch<E | ConditionFailure>(memory, entries, async () => {
    for (const entry of entries) {
      const conditions = versionConditions(entry, id => modelFor(id) !== undefined);
      if (Result.isFailure(conditions)) return conditions;
      for (const { id, version, write: exclusive } of conditions.value) {
        switch (modelFor(id)) {
          ${models.map(({name,binding}) => `case '${name}': {
            const table = schema.${binding};
            const rows = await client.select({ id: table.id }).from(table)
              .where(and(eq(table.id, v.parse(${name}Ids.existed, id)), eq(table.version, version)))
              .for(exclusive ? 'update' : 'share');
            if (!rows.length) return Result.fail(versionConflict);
            break;
          }`).join('\n          ')}
        }
      }
      const result = await write(entry);
      if (Result.isFailure(result)) return result;
    }
    return Result.succeed();
  });
}

async function writeBatch<E>(
  memory: RepositoryMemory, entries: readonly Entry[],
  run: () => Result.ResultAsync<void, E>,
): Result.ResultAsync<void, E | ConditionFailure> {
  const ids = new Set<string>();
  for (const { next, pre } of entries) {
    const id = (next ?? pre!).id;
    if (!modelFor(id)) return Result.fail({ step: 'save', error: { code: 'UNSUPPORTED_ASSERTION' } } as const);
    if (ids.has(id)) return Result.fail({ step: 'save', error: { code: 'DUPLICATE_WRITE' } } as const);
    ids.add(id);
  }
  const saved = await run();
  if (Result.isSuccess(saved)) {
    for (const id of ids) {
      switch (modelFor(id)) {
        ${models.map(({name}) => `case '${name}': memory.invalidate('${name}', v.parse(${name}Ids.id, id)); break;`).join('\n        ')}
      }
    }
  }
  return saved;
}

@Injectable()
export class Repository {
  constructor(
    private readonly db: { readonly transactionClient: Client } = inject(DrizzleService),
    private readonly memory = inject(RepositoryMemory),
  ) {}

  save<C extends Change>(changes: readonly C[]): Result.ResultAsync<void, SaveError<C>>;
  async save(changes: readonly Change[]): Result.ResultAsync<void, SaveError<Change>> {
    const client = this.db.transactionClient;
    if (!changes.length) return Result.succeed();
    const entries = changes.map(source => ({ source, ...openChange(source) }));
    return execute<SaveError<Change>, typeof entries[number]>(client, this.memory, entries, async ({ source, next }) => {
      switch (modelFor(next.id)) {
        ${models.map(({name,type}) => `case '${name}':
          return write${type}(client, prepare${type}(source as Persistable<typeof Domain.${name}>));`).join('\n        ')}
        default: return Result.fail({ step: 'save', error: { code: 'UNSUPPORTED_ASSERTION' } } as const);
      }
    });
  }
}
`;
}
