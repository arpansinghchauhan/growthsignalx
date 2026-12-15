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
