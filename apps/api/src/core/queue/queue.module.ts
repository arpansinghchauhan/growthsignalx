import { DynamicModule, Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { QueueService } from './queue.service';

@Module({})
export class QueueModule {
  /**
   * The HTTP process only sends jobs and checks the queue: it runs no maintenance or schedules
   * (ADR-0006) and it boots even when the queue is down.
   */
  static register({ httpProcess = false } = {}): DynamicModule {
    return {
      module: QueueModule,
      providers: [
        {
          provide: QueueService,
          inject: [APP_CONFIG],
          useFactory: (config: AppConfig) =>
            new QueueService(
              async () => {
                // pg-boss is ESM-only, so it is loaded when the queue starts.
                const { PgBoss } = await import('pg-boss');
                return new PgBoss({
                  connectionString: config.databaseUrl,
                  supervise: !httpProcess,
                  schedule: !httpProcess,
                });
              },
              { lazy: httpProcess },
            ),
        },
      ],
      exports: [QueueService],
    };
  }
}
