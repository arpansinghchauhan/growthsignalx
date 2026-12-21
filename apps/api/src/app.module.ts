import { Module } from '@nestjs/common';
import { ApiCoreModule } from './core/api-core.module';
import { ConfigModule } from './core/config/config.module';
import { EventsModule } from './core/events/events.module';
import { I18nModule } from './core/i18n/i18n.module';
import { StorageModule } from './core/storage/storage.module';
import { AuditModule } from './modules/audit/audit.module';
import { CitiesModule } from './modules/cities/cities.module';
import { CollectionAdminModule } from './modules/collection/collection-admin.module';
import { CollectionModule } from './modules/collection/collection.module';
import { EditionsModule } from './modules/editions/editions.module';
import { HealthModule } from './modules/health/health.module';
import { IdentityModule } from './modules/identity/identity.module';
import { IntakeModule } from './modules/intake/intake.module';
import { MonitoringAdminModule } from './modules/monitoring/monitoring-admin.module';
import { ReviewModule } from './modules/review/review.module';

/** HTTP process. It never runs jobs (ADR-0006). */
@Module({
  imports: [
    ConfigModule,
    ApiCoreModule,
    EventsModule,
    I18nModule,
    StorageModule,
    HealthModule,
    CitiesModule,
    CollectionModule,
    CollectionAdminModule,
    EditionsModule,
    IdentityModule,
    AuditModule,
    IntakeModule,
    ReviewModule,
    MonitoringAdminModule,
  ],
})
export class AppModule {}
