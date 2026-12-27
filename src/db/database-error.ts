import postgres from 'postgres';

const connectionCodes = new Set([
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
  'CONNECTION_ENDED',
  'CONNECT_TIMEOUT',
  'CANCEL_UNANSWERED',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
]);
const unavailableClasses = new Set(['08', '53', '57']);
const conflictCodes = new Set(['40001', '40P01', '55P03']);

export type DatabaseError =
  | { readonly kind: 'DB_CONFLICT' | 'DB_UNAVAILABLE'; readonly code: string }
  | { readonly kind: 'CONSTRAINT_VIOLATION'; readonly code: string; readonly constraint: string | undefined };

export function classifyDatabaseError(error: unknown): DatabaseError | undefined {
  // Drizzle wraps the driver error in DrizzleQueryError.
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (!(cause instanceof Error) || !('code' in cause) || typeof cause.code !== 'string') return;
  const { code } = cause;
  if (!(cause instanceof postgres.PostgresError)) {
    return connectionCodes.has(code) ? { kind: 'DB_UNAVAILABLE', code } : undefined;
  }
  if (conflictCodes.has(code)) return { kind: 'DB_CONFLICT', code };
  if (unavailableClasses.has(code.slice(0, 2))) return { kind: 'DB_UNAVAILABLE', code };
  if (code.startsWith('23')) {
    return { kind: 'CONSTRAINT_VIOLATION', code, constraint: cause.constraint_name };
  }
}

export function violatedConstraint(error: unknown): string | undefined {
  const detail = classifyDatabaseError(error);
  return detail?.kind === 'CONSTRAINT_VIOLATION' ? detail.constraint : undefined;
}
