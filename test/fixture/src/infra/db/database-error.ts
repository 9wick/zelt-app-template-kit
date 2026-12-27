export { violatedConstraint } from 'zelt-app-template-kit/db';

export const toServerError = (error: unknown, operation: string) =>
  new Error(operation, { cause: error });
