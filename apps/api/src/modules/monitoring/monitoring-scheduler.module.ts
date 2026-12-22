import { Module } from '@nestjs/common';
import { CheckJobProducer, SummaryJobProducer } from './jobs/monitoring.jobs';
import { monitoringConfigProvider } from './monitoring.providers';
import { MonitoringSchedulerService } from './services/monitoring-scheduler.service';

/** The scheduler process only. */
@Module({
  providers: [
    monitoringConfigProvider,
    CheckJobProducer,
    SummaryJobProducer,
    MonitoringSchedulerService,
  ],
})
export class MonitoringSchedulerModule {}
