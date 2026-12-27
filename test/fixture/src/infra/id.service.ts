import { Injectable } from '@zeltjs/core';
import { createIdGenerator } from 'zelt-app-template-kit/id/generator';
import { idPrefix } from '@app/domain/id';

@Injectable()
export class IdService {
  readonly next = createIdGenerator(idPrefix);
}
