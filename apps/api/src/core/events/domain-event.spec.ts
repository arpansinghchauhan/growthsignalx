import { Injectable } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { RequestContextService } from '../context/request-context.service';
import { DomainEvent } from './domain-event';
import { EventsModule } from './events.module';

class ProbeHappened extends DomainEvent {
  static readonly eventName = 'probe.thing.happened';
  readonly name = ProbeHappened.eventName;

  constructor(readonly thingId: string) {
    super();
  }
}

@Injectable()
class ProbeListener {
  readonly seen: ProbeHappened[] = [];

  @OnEvent(ProbeHappened.eventName)
  on(event: ProbeHappened): void {
    this.seen.push(event);
  }
}

describe('DomainEvent', () => {
  const context = new RequestContextService();

  it('takes the actor and trace id from the running request', () => {
    const event = context.run(
      { traceId: 'trace-1', userId: 'user-1' },
      () => new ProbeHappened('a'),
    );
    expect(event).toMatchObject({
      name: 'probe.thing.happened',
      thingId: 'a',
      actorId: 'user-1',
      traceId: 'trace-1',
    });
    expect(event.occurredAt).toBeInstanceOf(Date);
  });

  it('has no actor and a new trace id outside a request', () => {
    const event = new ProbeHappened('a');
    expect(event.actorId).toBeNull();
    expect(event.traceId).toEqual(expect.any(String));
  });

  it('gives every event its own id', () => {
    expect(new ProbeHappened('a').eventId).not.toBe(new ProbeHappened('a').eventId);
  });

  it('reaches a listener through the global emitter', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [EventsModule],
      providers: [ProbeListener],
    }).compile();
    await moduleRef.init();
    const event = new ProbeHappened('a');
    moduleRef.get(EventEmitter2).emit(event.name, event);
    expect(moduleRef.get(ProbeListener).seen).toEqual([event]);
    await moduleRef.close();
  });
});
