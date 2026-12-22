import { DomainEvent } from '../../../core/events/domain-event';

export class AlertOpenedEvent extends DomainEvent {
  readonly name = 'monitoring.alert.opened';
  constructor(readonly alertId: string) {
    super();
  }
}

export class AlertResolvedEvent extends DomainEvent {
  readonly name = 'monitoring.alert.resolved';
  constructor(readonly alertId: string) {
    super();
  }
}
