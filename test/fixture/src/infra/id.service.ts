export class IdService {
  next(_model: 'book'): string {
    return crypto.randomUUID();
  }
}
