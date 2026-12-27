import { Result } from '@praha/byethrow';

export const versionConflict = { step: 'save', error: { code: 'CONFLICT' } } as const;

export function createConstraintFailure(adapter: {
  violatedConstraint(error: unknown): string | undefined;
  toServerError(error: unknown, operation: string): Error;
}) {
  return function constraintFailure<Code extends string>(
    error: unknown,
    operation: string,
    constraintErrors: Readonly<Record<string, Code>>,
  ) {
    const constraint = adapter.violatedConstraint(error);
    if (constraint !== undefined && Object.hasOwn(constraintErrors, constraint)) {
      const code = constraintErrors[constraint];
      if (code !== undefined)
        return Result.fail({ step: 'save', error: { code, $constraint: constraint } } as const);
    }
    throw adapter.toServerError(error, operation);
  };
}
