import assert from 'node:assert/strict';
import test from 'node:test';
import { Result } from '@praha/byethrow';
import { createConstraintFailure } from 'zelt-app-template-kit/repository';

const failure = createConstraintFailure({
  violatedConstraint: (error) => error.constraint,
  toServerError: (cause, operation) => new Error(operation, { cause }),
});

test('only mapped constraints become domain failures', () => {
  const error = { constraint: 'unique_title' };
  assert.deepEqual(
    failure(error, 'book.save', { unique_title: 'TAKEN' }),
    Result.fail({ step: 'save', error: { code: 'TAKEN', $constraint: 'unique_title' } }),
  );
  assert.throws(() => failure(error, 'book.save', {}), { message: 'book.save', cause: error });
});

test('inherited properties do not count as constraint mappings', () => {
  const error = { constraint: 'constructor' };
  assert.throws(() => failure(error, 'book.save', {}), { message: 'book.save', cause: error });
});
