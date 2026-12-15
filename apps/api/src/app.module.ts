import { Module } from '@nestjs/common';
import { ApiCoreModule } from './core/api-core.module';
import { ConfigModule } from './core/config/config.module';
import { EventsModule } from './core/events/events.module';
import { I18nModule } from './core/i18n/i18n.module';
import { StorageModule } from './core/storage/storage.module';
import { CitiesModule } from './modules/cities/cities.module';
import { EditionsModule } from './modules/editions/editions.module';
import { HealthModule } from './modules/health/health.module';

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
    EditionsModule,
  ],
})
export class AppModule {}
