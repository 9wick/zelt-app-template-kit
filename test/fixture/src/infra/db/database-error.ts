import postgres from 'postgres';

export const violatedConstraint = (error: unknown) =>
  error instanceof Error && error.cause instanceof postgres.PostgresError
    ? error.cause.constraint_name
    : undefined;

export const toServerError = (error: unknown, operation: string) =>
  new Error(operation, { cause: error });
