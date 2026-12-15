import { Module } from '@nestjs/common';
import { ConfigModule } from './core/config/config.module';
import { EventsModule } from './core/events/events.module';
import { QueueModule } from './core/queue/queue.module';

/** Job producer. Features register their schedules here. */
@Module({ imports: [ConfigModule, EventsModule, QueueModule.register()] })
export class SchedulerModule {}
