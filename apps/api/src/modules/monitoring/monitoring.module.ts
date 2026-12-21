import { Module, OnApplicationBootstrap } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { QueueService } from '../../core/queue/queue.service';
import { CheckJob, SummaryJob } from './jobs/monitoring.jobs';
import { CollectionAlertListener } from './listeners/collection.listener';
import { channelsProvider, monitoringConfigProvider } from './monitoring.providers';
import { HealthAlertRepository } from './repositories/health-alert.repository';
import { SnapshotRepository } from './repositories/snapshot.repository';
import { MonitoringService } from './services/monitoring.service';
import { NotificationService } from './services/notification.service';

/** Health checks and notifications (Feature007). Only the worker process loads it. */
@Module({
  imports: [DatabaseModule],
  providers: [
    monitoringConfigProvider,
    channelsProvider,
    HealthAlertRepository,
    SnapshotRepository,
    NotificationService,
    MonitoringService,
    CollectionAlertListener,
    CheckJob,
    SummaryJob,
  ],
})
export class MonitoringModule implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly check: CheckJob,
    private readonly summary: SummaryJob,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.consume(this.check);
    await this.queue.consume(this.summary);
  }
}
