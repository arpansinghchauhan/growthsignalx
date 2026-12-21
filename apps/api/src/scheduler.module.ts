import { Module } from '@nestjs/common';
import { ConfigModule } from './core/config/config.module';
import { EventsModule } from './core/events/events.module';
import { QueueModule } from './core/queue/queue.module';
import { CollectionSchedulerModule } from './modules/collection/collection-scheduler.module';

import { MonitoringSchedulerModule } from './modules/monitoring/monitoring-scheduler.module';

/**
 * Job producer. Features register their schedules here. CollectionSchedulerModule imports
 * CollectionModule, which syncs the source config on boot, so the schedules never depend on the
 * api having started first (Feature003 §4).
 */
@Module({
  imports: [
    ConfigModule,
    EventsModule,
    QueueModule.register(),
    CollectionSchedulerModule,
    MonitoringSchedulerModule,
  ],
})
export class SchedulerModule {}
