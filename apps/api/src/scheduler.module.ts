import { Module } from '@nestjs/common';
import { ConfigModule } from './core/config/config.module';
import { EventsModule } from './core/events/events.module';
import { QueueModule } from './core/queue/queue.module';
import { CollectionModule } from './modules/collection/collection.module';

/**
 * Job producer. Features register their schedules here. CollectionModule syncs the source config on
 * boot, so the schedules never depend on the api having started first (Feature003 §4).
 */
@Module({ imports: [ConfigModule, EventsModule, QueueModule.register(), CollectionModule] })
export class SchedulerModule {}
