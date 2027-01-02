import type { Result } from '@praha/byethrow';
import { toCommandReply } from 'zelt-app-template-kit/command-reply';

declare const result:
  | Result.Success<{ id: string }>
  | Result.Failure<{ code: 'FULL'; capacity: number; $actorId: string }>
  | Result.Failure<{ code: 'CLOSED'; $cause: Error }>;

const reply = toCommandReply(result);
if ('status' in reply) {
  const status: 422 = reply.status;
  if (reply.body.code === 'FULL') {
    const capacity: number = reply.body.capacity;
    // @ts-expect-error Server-only fields must stay out of the client contract.
    reply.body.$actorId;
  } else {
    const code: 'CLOSED' = reply.body.code;
  }
} else {
  const id: string = reply.id;
}
