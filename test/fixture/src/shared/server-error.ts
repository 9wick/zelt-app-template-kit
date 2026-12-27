export class Panic extends Error {
  constructor(detail: { kind: string }) {
    super(detail.kind);
  }
}
