import { DomainEvent } from '../../../core/events/domain-event';

/** The pages of an intake item's document are stored. The triage step starts from here. */
export class DocumentRenderedEvent extends DomainEvent {
  readonly name = 'processing.document.rendered';
  constructor(
    readonly intakeItemId: string,
    readonly documentId: string,
  ) {
    super();
  }
}

/** Triage decided. `triagedOut` items are kept and listed for rescue (Feature004 §4 step 2). */
export class IntakeItemTriagedEvent extends DomainEvent {
  readonly name = 'processing.intakeItem.triaged';
  constructor(
    readonly intakeItemId: string,
    readonly label: string,
    readonly localRelevance: string,
    readonly triagedOut: boolean,
  ) {
    super();
  }
}

/** A step gave up on the item. `reason` is a code, never document text. */
export class IntakeItemFailedEvent extends DomainEvent {
  readonly name = 'processing.intakeItem.failed';
  constructor(
    readonly intakeItemId: string,
    readonly step: string,
    readonly reason: string,
  ) {
    super();
  }
}

/** A draft Record with its evidence exists. Later steps (pii, dedupe, score) start from here. */
export class RecordDraftedEvent extends DomainEvent {
  readonly name = 'processing.record.drafted';
  constructor(
    readonly recordId: string,
    readonly intakeItemId: string,
  ) {
    super();
  }
}

/** The pii step finished: personal values are stripped and the flags are set. No values here. */
export class PiiCheckedEvent extends DomainEvent {
  readonly name = 'processing.pii.checked';
  constructor(
    readonly recordId: string,
    readonly intakeItemId: string,
    readonly containsPersonalData: boolean,
  ) {
    super();
  }
}
