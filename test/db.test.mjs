import assert from 'node:assert/strict';
import test from 'node:test';
import { Result } from '@praha/byethrow';
import postgres from 'postgres';
import { classifyDatabaseError, violatedConstraint, withResultTransaction } from 'zelt-app-template-kit/db';

const pgError = (code, constraint_name) => new postgres.PostgresError({ code, constraint_name });
const wrapped = (cause) => new Error('query failed', { cause });

test('only integrity violations expose a constraint, with or without a Drizzle wrapper', () => {
  const error = pgError('23505', 'book_title_key');
  for (const cause of [error, wrapped(error)]) {
    assert.equal(violatedConstraint(cause), 'book_title_key');
    assert.deepEqual(classifyDatabaseError(cause), {
      kind: 'CONSTRAINT_VIOLATION',
      code: '23505',
      constraint: 'book_title_key',
    });
  }
  assert.equal(violatedConstraint(pgError('42601', 'book_title_key')), undefined);
  assert.deepEqual(classifyDatabaseError(pgError('23502')), {
    kind: 'CONSTRAINT_VIOLATION',
    code: '23502',
    constraint: undefined,
  });
});

test('distinguishes transaction conflicts from server and connection outages', () => {
  for (const code of ['40001', '40P01', '55P03']) {
    assert.deepEqual(classifyDatabaseError(wrapped(pgError(code))), { kind: 'DB_CONFLICT', code });
  }
  for (const code of ['08006', '53300', '57014']) {
    assert.deepEqual(classifyDatabaseError(pgError(code)), { kind: 'DB_UNAVAILABLE', code });
  }
  for (const code of ['ECONNRESET', 'CONNECT_TIMEOUT', 'CONNECTION_CLOSED']) {
    const error = Object.assign(new Error(), { code });
    assert.deepEqual(classifyDatabaseError(wrapped(error)), { kind: 'DB_UNAVAILABLE', code });
  }
});

test('unknown errors and non-driver SQLSTATEs stay unclassified', () => {
  for (const error of [null, 'oops', new Error(), pgError('42601'), Object.assign(new Error(), { code: '40001' })]) {
    assert.equal(classifyDatabaseError(error), undefined);
  }
});

test('accepts synchronous results and propagates a failed rollback', async () => {
  const failure = Result.fail('aborted');
  assert.equal(await withResultTransaction((run) => run(), () => failure), failure);
  const rollbackError = new Error('rollback failed');
  const transaction = (run) => run().catch(() => Promise.reject(rollbackError));
  await assert.rejects(withResultTransaction(transaction, () => failure), (e) => e === rollbackError);
});
