import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { AuditModule } from '../audit/audit.module';
import { CitiesModule } from '../cities/cities.module';
import { HealthAdminController } from './controllers/health-admin.controller';
import { channelsProvider, monitoringConfigProvider } from './monitoring.providers';
import { HealthAlertRepository } from './repositories/health-alert.repository';
import { SnapshotRepository } from './repositories/snapshot.repository';
import { HealthAdminService } from './services/health-admin.service';
import { NotificationService } from './services/notification.service';

/** The health dashboard's endpoints (Feature007 §6). Only the api process loads it. */
@Module({
  imports: [DatabaseModule, AuditModule, CitiesModule],
  controllers: [HealthAdminController],
  providers: [
    monitoringConfigProvider,
    channelsProvider,
    HealthAlertRepository,
    SnapshotRepository,
    NotificationService,
    HealthAdminService,
  ],
})
export class MonitoringAdminModule {}
