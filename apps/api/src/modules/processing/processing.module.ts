import { Module, OnApplicationBootstrap } from '@nestjs/common';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { QueueService } from '../../core/queue/queue.service';
import { StorageModule } from '../../core/storage/storage.module';
import { DocumentRepository } from '../collection/repositories/document.repository';
import { SourceRepository } from '../collection/repositories/source.repository';
import { RenderJob } from './jobs/render.job';
import { DocumentArchivedListener } from './listeners/document-archived.listener';
import { HTML_RENDERER, PlaywrightHtmlRenderer } from './render/html-renderer';
import { MupdfPdfRenderer, PDF_RENDERER } from './render/pdf-renderer';
import { IntakeItemRepository } from './repositories/intake-item.repository';
import { IntakeService } from './services/intake.service';
import { RenderService } from './services/render.service';

/**
 * The worker side of document processing (Feature004). Later steps (triage, extract, …) add their
 * jobs here. The process also needs `EventsModule` and `QueueModule`.
 */
@Module({
  imports: [DatabaseModule, StorageModule],
  providers: [
    { provide: PDF_RENDERER, useClass: MupdfPdfRenderer },
    { provide: HTML_RENDERER, useClass: PlaywrightHtmlRenderer },
    DocumentRepository,
    SourceRepository,
    IntakeItemRepository,
    RequestContextService,
    RenderService,
    RenderJob,
    IntakeService,
    DocumentArchivedListener,
  ],
})
export class ProcessingModule implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly renderJob: RenderJob,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.consume(this.renderJob);
  }
}
