import 'drizzle-metadata/register';
import type {} from 'drizzle-metadata';

export type RepositoryChild = {
  readonly field: string;
  readonly select: 'row' | { readonly column: string };
};

declare module 'drizzle-metadata' {
  interface TableMetadata {
    repository?: true;
    constraintErrors?: Readonly<Record<string, string>>;
  }
  interface ColumnMetadata {
    repositoryChild?: RepositoryChild;
    repositoryInsertOnly?: true;
    repositoryCodec?: 'epochMillis';
  }
}
