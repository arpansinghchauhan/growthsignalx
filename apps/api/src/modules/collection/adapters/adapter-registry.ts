import { Inject, Injectable } from '@nestjs/common';
import type { Adapter } from './adapter';

/** Provide the adapters of a feature under this token: `{ provide: ADAPTERS, useFactory: ... }`. */
export const ADAPTERS = Symbol('ADAPTERS');

/** Adapters by source key. */
@Injectable()
export class AdapterRegistry {
  private readonly byKey = new Map<string, Adapter>();

  constructor(@Inject(ADAPTERS) adapters: Adapter[]) {
    for (const adapter of adapters) {
      if (this.byKey.has(adapter.key)) throw new Error(`Two adapters for source ${adapter.key}`);
      this.byKey.set(adapter.key, adapter);
    }
  }

  get(key: string): Adapter | undefined {
    return this.byKey.get(key);
  }
}
