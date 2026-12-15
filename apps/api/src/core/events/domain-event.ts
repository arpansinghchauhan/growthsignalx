import { randomUUID } from 'node:crypto';
import { RequestContextService } from '../context/request-context.service';

/**
 * Base of every domain event (ENGINEERING_STANDARDS §6). An event carries ids, never whole
 * entities, and its listeners are idempotent.
 */
export abstract class DomainEvent {
  /** `<module>.<entity>.<pastTenseVerb>`, for example `records.record.published`. */
  abstract readonly name: `${string}.${string}.${string}`;
  readonly eventId = randomUUID();
  readonly occurredAt = new Date();
  /** The user whose request caused the event; null for jobs and the system. */
  readonly actorId: string | null;
  readonly traceId: string;

  constructor() {
    const current = new RequestContextService().get();
    this.actorId = current?.userId ?? null;
    this.traceId = current?.traceId ?? randomUUID();
  }
}
