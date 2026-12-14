import { Module } from '@nestjs/common';
import { ConfigModule } from './core/config/config.module';
import { QueueModule } from './core/queue/queue.module';
import { StorageModule } from './core/storage/storage.module';

/** Job consumer. Features register their handlers here. */
@Module({ imports: [ConfigModule, QueueModule.register(), StorageModule] })
export class WorkerModule {}
