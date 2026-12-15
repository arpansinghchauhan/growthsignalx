import { DomainEvent } from '../../../core/events/domain-event';
import type { FetchErrorKind } from '../http/fetch-error';

/** A new original is stored. Feature004 renders and reads it. */
export class DocumentArchivedEvent extends DomainEvent {
  readonly name = 'collection.document.archived';
  constructor(
    readonly documentId: string,
    readonly sourceId: string,
  ) {
    super();
  }
}

/** A source was set to `unavailable` (Feature007 raises the alert). */
export class SourceUnavailableEvent extends DomainEvent {
  readonly name = 'collection.source.unavailable';
  constructor(
    readonly sourceId: string,
    readonly errorKind: FetchErrorKind | null,
  ) {
    super();
  }
}

export class FetchRunFailedEvent extends DomainEvent {
  readonly name = 'collection.fetchRun.failed';
  constructor(
    readonly sourceId: string,
    readonly fetchRunId: string,
    readonly errorKind: FetchErrorKind,
  ) {
    super();
  }
}
