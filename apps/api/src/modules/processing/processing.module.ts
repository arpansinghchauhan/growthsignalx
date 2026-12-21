import { Logger, Module, OnApplicationBootstrap } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { APP_CONFIG } from '../../core/config/config.module';
import { RequestContextService } from '../../core/context/request-context.service';
import { DatabaseModule } from '../../core/database/database.module';
import { QueueService } from '../../core/queue/queue.service';
import { StorageModule } from '../../core/storage/storage.module';
import { DocumentRepository } from '../collection/repositories/document.repository';
import { SourceRepository } from '../collection/repositories/source.repository';
import { EditionRepository } from '../editions/repositories/edition.repository';
import { AiCallService } from './ai/ai-call.service';
import { AI_CLIENT, type AiClient } from './ai/ai-client';
import { AnthropicAiClient } from './ai/anthropic-ai-client';
import { MockAiClient } from './ai/mock-ai-client';
import { AvailabilityJob } from './jobs/availability.job';
import { DedupeJob } from './jobs/dedupe.job';
import { EditionizeJob } from './jobs/editionize.job';
import { ExtractJob } from './jobs/extract.job';
import { PiiJob } from './jobs/pii.job';
import { IntakeSweeperService } from './services/intake-sweeper.service';
import { PiiRecheckSweeperService } from './services/pii-recheck-sweeper.service';
import { RenderJob } from './jobs/render.job';
import { ScoreJob } from './jobs/score.job';
import { TriageJob } from './jobs/triage.job';
import { DocumentArchivedListener } from './listeners/document-archived.listener';
import { DocumentRenderedListener } from './listeners/document-rendered.listener';
import { RecordDraftedListener } from './listeners/record-drafted.listener';
import { RecordScoredListener } from './listeners/record-scored.listener';
import { HTML_RENDERER, PlaywrightHtmlRenderer } from './render/html-renderer';
import { MupdfPdfRenderer, PDF_RENDERER } from './render/pdf-renderer';
import { EditionCopyRepository } from './repositories/edition-copy.repository';
import { IntakeItemRepository } from './repositories/intake-item.repository';
import { RecordPipelineRepository } from './repositories/record-pipeline.repository';
import { RecordRepository } from './repositories/record.repository';
import { DedupeService } from './services/dedupe.service';
import { EditionizeService } from './services/editionize.service';
import { ExtractService } from './services/extract.service';
import { PiiService } from './services/pii.service';
import { IntakeService } from './services/intake.service';
import { RenderService } from './services/render.service';
import { RescueService } from './services/rescue.service';
import { ScoreService } from './services/score.service';
import { TriageService } from './services/triage.service';

/**
 * The worker side of document processing (Feature004). Later steps (pii, dedupe, …) add their
 * jobs here. The process also needs `EventsModule` and `QueueModule`.
 */
@Module({
  imports: [DatabaseModule, StorageModule],
  providers: [
    { provide: PDF_RENDERER, useClass: MupdfPdfRenderer },
    { provide: HTML_RENDERER, useClass: PlaywrightHtmlRenderer },
    {
      provide: AI_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): AiClient => {
        const { anthropicApiKey } = config.processing;
        if (anthropicApiKey) return new AnthropicAiClient(anthropicApiKey);
        if (config.nodeEnv === 'production') {
          throw new Error(
            'ANTHROPIC_API_KEY is required in production (the mock AI client is for dev and tests)',
          );
        }
        new Logger('ProcessingModule').warn('ANTHROPIC_API_KEY is empty: using the mock AI client');
        return new MockAiClient();
      },
    },
    AiCallService,
    RecordRepository,
    DocumentRepository,
    SourceRepository,
    IntakeItemRepository,
    RequestContextService,
    RenderService,
    RenderJob,
    IntakeService,
    IntakeSweeperService,
    PiiRecheckSweeperService,
    TriageService,
    TriageJob,
    ExtractService,
    ExtractJob,
    PiiService,
    PiiJob,
    RescueService,
    RecordPipelineRepository,
    DedupeService,
    DedupeJob,
    ScoreService,
    ScoreJob,
    AvailabilityJob,
    EditionRepository,
    EditionCopyRepository,
    EditionizeService,
    EditionizeJob,
    DocumentArchivedListener,
    RecordScoredListener,
    DocumentRenderedListener,
    RecordDraftedListener,
  ],
  exports: [RescueService],
})
export class ProcessingModule implements OnApplicationBootstrap {
  constructor(
    private readonly queue: QueueService,
    private readonly renderJob: RenderJob,
    private readonly triageJob: TriageJob,
    private readonly extractJob: ExtractJob,
    private readonly piiJob: PiiJob,
    private readonly dedupeJob: DedupeJob,
    private readonly scoreJob: ScoreJob,
    private readonly availabilityJob: AvailabilityJob,
    private readonly editionizeJob: EditionizeJob,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.consume(this.renderJob);
    await this.queue.consume(this.triageJob);
    await this.queue.consume(this.extractJob);
    await this.queue.consume(this.piiJob);
    await this.queue.consume(this.dedupeJob);
    await this.queue.consume(this.scoreJob);
    await this.queue.consume(this.availabilityJob);
    await this.queue.consume(this.editionizeJob);
  }
}
