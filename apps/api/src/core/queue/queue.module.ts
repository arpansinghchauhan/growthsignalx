import { Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { QueueService } from './queue.service';

@Module({
  providers: [
    {
      provide: QueueService,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new QueueService(async () => {
          // pg-boss is ESM-only, so it is loaded when the queue starts.
          const { PgBoss } = await import('pg-boss');
          return new PgBoss(config.databaseUrl);
        }),
    },
  ],
  exports: [QueueService],
})
export class QueueModule {}
