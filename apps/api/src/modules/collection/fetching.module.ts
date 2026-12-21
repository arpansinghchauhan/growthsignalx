import { Module, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { APP_CONFIG } from '../../core/config/config.module';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { QueueService } from '../../core/queue/queue.service';
import { StorageModule } from '../../core/storage/storage.module';
import { SnapshotJob } from '../intake/jobs/snapshot.job';
import { DocumentStoreService } from '../intake/services/document-store.service';
import { SnapshotService } from '../intake/services/snapshot.service';
import { RenderJobProducer } from '../processing/jobs/render.definition';
import { IntakeItemRepository } from '../processing/repositories/intake-item.repository';
import { kanpurAdapters } from './adapters/kanpur-adapters';
import { upNationalAdapters } from './adapters/up-national-adapters';
import { ADAPTERS, AdapterRegistry } from './adapters/adapter-registry';
import { BrowserTransport } from './http/browser-transport';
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
    // One shared browser per worker; it starts only when a needsJs source runs (none in v1).
    BrowserTransport,
    {
      provide: PoliteHttpClient,
      inject: [APP_CONFIG, BrowserTransport],
      useFactory: ({ collection }: AppConfig, browser: BrowserTransport) =>
        new PoliteHttpClient({ ...collection, renderTransport: browser.transport }),
    },
    SourceRepository,
    DocumentRepository,
    FetchRunRepository,
    RequestContextService,
    ArchiveService,
    FetchService,
    FetchJob,
    // A pasted link is fetched here, by the same polite client (Feature005 §4).
    IntakeItemRepository,
    DocumentStoreService,
    RenderJobProducer,
    SnapshotService,
    SnapshotJob,
  ],
  exports: [FetchJob],
})
export class FetchingModule implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(
    private readonly queue: QueueService,
    private readonly fetchJob: FetchJob,
    private readonly snapshotJob: SnapshotJob,
    private readonly browser: BrowserTransport,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.consume(this.fetchJob);
    await this.queue.consume(this.snapshotJob);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.browser.close();
  }
}
