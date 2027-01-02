import assert from 'node:assert/strict';
import test from 'node:test';
import { Result } from '@praha/byethrow';
import { toCommandReply } from 'zelt-app-template-kit/command-reply';

test('returns the command success value unchanged', () => {
  const value = { id: 'room-1' };
  assert.equal(toCommandReply(Result.succeed(value)), value);
});

test('returns domain failures as 422 JSON without private fields', () => {
  const error = { code: 'CAPACITY_EXCEEDED', capacity: 4, $actorId: 'u1', $cause: 'internal' };
  const reply = toCommandReply(Result.fail(error));
  assert.equal(reply.status, 422);
  assert.equal(reply.format, 'json');
  assert.deepEqual(reply.body, { code: 'CAPACITY_EXCEEDED', capacity: 4 });
});
