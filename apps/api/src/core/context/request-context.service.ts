import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';

export interface RequestContext {
  requestId: string;
  traceId: string;
  userId?: string;
  jobName?: string;
}

// One store per process, so the logger can read it before dependency injection exists.
const store = new AsyncLocalStorage<RequestContext>();

/** The ids of the HTTP request or job that is running. */
@Injectable()
export class RequestContextService {
  run<T>(context: Partial<RequestContext>, work: () => T): T {
    return store.run({ requestId: randomUUID(), traceId: randomUUID(), ...context }, work);
  }

  get(): RequestContext | undefined {
    return store.getStore();
  }
}
