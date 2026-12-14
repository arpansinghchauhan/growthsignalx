import { Module } from '@nestjs/common';
import { ConfigModule } from './core/config/config.module';
import { StorageModule } from './core/storage/storage.module';

/** HTTP process. It never runs jobs (ADR-0006). */
@Module({ imports: [ConfigModule, StorageModule] })
export class AppModule {}
