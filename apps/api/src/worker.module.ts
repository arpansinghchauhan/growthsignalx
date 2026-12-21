import { Module } from '@nestjs/common';
import { ConfigModule } from './core/config/config.module';
import { EventsModule } from './core/events/events.module';
import { I18nModule } from './core/i18n/i18n.module';
import { QueueModule } from './core/queue/queue.module';
import { StorageModule } from './core/storage/storage.module';
import { FetchingModule } from './modules/collection/fetching.module';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { ProcessingModule } from './modules/processing/processing.module';

/** Job consumer. Features register their handlers here. */
@Module({
  imports: [
    ConfigModule,
    EventsModule,
    I18nModule,
    QueueModule.register(),
    StorageModule,
    FetchingModule,
    ProcessingModule,
    MonitoringModule,
  ],
})
export class WorkerModule {}
