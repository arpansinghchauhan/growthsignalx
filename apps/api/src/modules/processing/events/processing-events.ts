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

/**
 * A new draft matched an older record and was folded into it. `recordId` is the surviving record.
 * With `correction` set, its evidence was replaced by the new notice's (a corrigendum or extension)
 * and a published record needs a correction on approval (Feature005).
 */
export class RecordDedupedEvent extends DomainEvent {
  readonly name = 'processing.record.deduped';
  constructor(
    readonly recordId: string,
    readonly duplicateRecordId: string,
    readonly correction: boolean,
    /** A correction that was NOT applied because the record is published: the duplicate's evidence waits for an editor. */
    readonly pendingCorrection: boolean = false,
    /** The record that was soft-deleted and still holds the pending evidence. */
    readonly supersededRecordId: string = duplicateRecordId,
  ) {
    super();
  }
}

/** Attention score, urgency lane and availability of a record were (re)calculated. */
export class RecordScoredEvent extends DomainEvent {
  readonly name = 'processing.record.scored';
  constructor(
    readonly recordId: string,
    readonly attentionScore: number,
    readonly availability: string,
  ) {
    super();
  }
}

/** The pii step finished a complete check: personal values are stripped and the flags are set. No values here. */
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
