import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';

/** What a service tells the audit interceptor about the change it just made. */
export interface AuditCapture {
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

export interface RequestContext {
  requestId: string;
  traceId: string;
  userId?: string;
  jobName?: string;
  audit?: AuditCapture;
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
