import { DomainEvent } from '../../../core/events/domain-event';

export class UserCreatedEvent extends DomainEvent {
  readonly name = 'identity.user.created';
  constructor(readonly userId: string) {
    super();
  }
}

export class UserRoleChangedEvent extends DomainEvent {
  readonly name = 'identity.user.roleChanged';
  constructor(
    readonly userId: string,
    readonly from: string,
    readonly to: string,
  ) {
    super();
  }
}

export class UserDeactivatedEvent extends DomainEvent {
  readonly name = 'identity.user.deactivated';
  constructor(readonly userId: string) {
    super();
  }
}
