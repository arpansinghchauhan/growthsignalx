import { Module, OnApplicationBootstrap } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { APP_CONFIG } from '../../core/config/config.module';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { QueueService } from '../../core/queue/queue.service';
import { StorageModule } from '../../core/storage/storage.module';
import { kanpurAdapters } from './adapters/kanpur-adapters';
import { upNationalAdapters } from './adapters/up-national-adapters';
import { ADAPTERS, AdapterRegistry } from './adapters/adapter-registry';
import { PoliteHttpClient } from './http/polite-http-client';
import { FetchJob } from './jobs/fetch.job';
import { DocumentRepository } from './repositories/document.repository';
import { FetchRunRepository } from './repositories/fetch-run.repository';
import { SourceRepository } from './repositories/source.repository';
import { ArchiveService } from './services/archive.service';
import { FetchService } from './services/fetch.service';

/**
 * The worker side of collection: the polite client, the adapters, the fetch job. It does not sync
 * source config (the API does that on boot). The process also needs `EventsModule` and `QueueModule`.
 */
@Module({
  imports: [DatabaseModule, StorageModule],
  providers: [
    // Adapters of later features are added to this list.
    { provide: ADAPTERS, useFactory: () => [...kanpurAdapters(), ...upNationalAdapters()] },
    AdapterRegistry,
    {
      provide: PoliteHttpClient,
      inject: [APP_CONFIG],
      useFactory: ({ collection }: AppConfig) => new PoliteHttpClient(collection),
    },
    SourceRepository,
    DocumentRepository,
    FetchRunRepository,
    RequestContextService,
    ArchiveService,
    FetchService,
    FetchJob,
  ],
  exports: [FetchJob],
})
export class FetchingModule implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly fetchJob: FetchJob,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.consume(this.fetchJob);
  }
}
