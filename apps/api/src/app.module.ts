import { Module } from '@nestjs/common';
import { ApiCoreModule } from './core/api-core.module';
import { ConfigModule } from './core/config/config.module';
import { StorageModule } from './core/storage/storage.module';
import { HealthModule } from './modules/health/health.module';

/** HTTP process. It never runs jobs (ADR-0006). */
@Module({ imports: [ConfigModule, ApiCoreModule, StorageModule, HealthModule] })
export class AppModule {}
