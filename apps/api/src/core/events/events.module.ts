import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';

/**
 * The global event emitter. Publish with `emitter.emit(event.name, event)` and listen with
 * `@OnEvent`. Events stay inside the process that emits them; use a job to reach another one.
 */
@Module({ imports: [EventEmitterModule.forRoot()] })
export class EventsModule {}
