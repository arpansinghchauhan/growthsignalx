import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { QueueService } from '../../../core/queue/queue.service';
import { StorageService } from '../../../core/storage/storage.service';
import { DocumentRepository } from '../../collection/repositories/document.repository';
import { SourceRepository } from '../../collection/repositories/source.repository';
import { AiCallService, AiOutputInvalidError } from '../ai/ai-call.service';
import { isContentType } from '../ai/content-types';
import { TRIAGE_PROMPT_VERSION, triagePrompt } from '../ai/prompt-loader';
import { triageSchema } from '../ai/schemas';
import { IntakeItemFailedEvent, IntakeItemTriagedEvent } from '../events/processing-events';
import { ExtractJob } from '../jobs/extract.job';
import { IntakeItemRepository } from '../repositories/intake-item.repository';
import { clip, describeDocument, loadPageImages } from './model-input';

/** Triage looks at the first pages only (Feature004 §4 step 2). */
export const TRIAGE_PAGES = 2;
const TRIAGE_TEXT_LIMIT = 6000;
const TRIAGE_MAX_TOKENS = 400;

/** `processing.triage` (Feature004 §4 step 2): relevant or not, and what kind of document. */
@Injectable()
export class TriageService {
  private readonly logger = new Logger(TriageService.name);

  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly documents: DocumentRepository,
    private readonly sources: SourceRepository,
    private readonly storage: StorageService,
    private readonly ai: AiCallService,
    private readonly queue: QueueService,
    private readonly extractJob: ExtractJob,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly events: EventEmitter2,
  ) {}

  /** Safe to run again: a triaged item is not sent to the model a second time. */
  async run(intakeItemId: string): Promise<void> {
    const item = await this.intake.findById(intakeItemId);
    if (!item || item.status !== 'in_processing') {
      this.logger.warn({ message: 'triage skipped: item is not in processing', intakeItemId });
      return;
    }
    if (item.triageLabel !== null) {
      await this.continueAfterTriage(item.id, item.triageLabel, item.localRelevance);
      return;
    }
    const document = item.documentId ? await this.documents.findById(item.documentId) : null;
    if (!document || document.pageImageKeys.length === 0) {
      await this.fail(item.id, 'no_pages');
      return;
    }
    const source = document.sourceId ? await this.sources.findById(document.sourceId) : null;
    const images = await loadPageImages(this.storage, document, TRIAGE_PAGES);
    const text = [
      describeDocument(document, source?.name ?? null),
      item.rawText ? `\nPage text:\n${clip(item.rawText, TRIAGE_TEXT_LIMIT)}` : '',
    ].join('\n');
    const model = this.config.processing.modelTriage;

    try {
      const result = await this.ai.run(
        {
          task: 'triage',
          model,
          system: triagePrompt(),
          text,
          images,
          maxTokens: TRIAGE_MAX_TOKENS,
        },
        triageSchema,
      );
      const { label, localRelevance, reason } = result.data;
      await this.intake.update(item.id, {
        triageLabel: label,
        triageReason: reason,
        localRelevance,
        promptVersion: TRIAGE_PROMPT_VERSION,
        model,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      });
      await this.continueAfterTriage(item.id, label, localRelevance);
    } catch (error) {
      if (!(error instanceof AiOutputInvalidError)) throw error;
      await this.intake.update(item.id, {
        promptVersion: TRIAGE_PROMPT_VERSION,
        model,
        tokensIn: error.tokensIn,
        tokensOut: error.tokensOut,
      });
      await this.fail(item.id, error.code);
    }
  }

  private async continueAfterTriage(
    intakeItemId: string,
    label: string,
    localRelevance: string | null,
  ): Promise<void> {
    const relevance = localRelevance ?? 'none';
    const out = !isContentType(label) || relevance === 'none';
    if (out) await this.intake.update(intakeItemId, { status: 'triaged_out' });
    const event = new IntakeItemTriagedEvent(intakeItemId, label, relevance, out);
    this.events.emit(event.name, event);
    if (!out) await this.queue.enqueue(this.extractJob, { intakeItemId });
  }

  private async fail(intakeItemId: string, reason: string): Promise<void> {
    await this.intake.update(intakeItemId, { status: 'failed', error: reason });
    const event = new IntakeItemFailedEvent(intakeItemId, 'triage', reason);
    this.events.emit(event.name, event);
  }
}
