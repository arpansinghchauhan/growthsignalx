import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import type { IntakeItem } from '../../../core/database/generated/client';
import { StorageService } from '../../../core/storage/storage.service';
import { slugify } from '../../../shared/utils/slug';
import { DocumentRepository } from '../../collection/repositories/document.repository';
import { SourceRepository } from '../../collection/repositories/source.repository';
import { AiCallService, AiOutputInvalidError } from '../ai/ai-call.service';
import { PILLAR_BY_TYPE, isContentType } from '../ai/content-types';
import { EXTRACT_PROMPT_VERSION, extractPrompt } from '../ai/prompt-loader';
import { cleanFields, extractSchema } from '../ai/schemas';
import { IntakeItemFailedEvent, RecordDraftedEvent } from '../events/processing-events';
import { IntakeItemRepository } from '../repositories/intake-item.repository';
import { RecordRepository, type NewEvidence } from '../repositories/record.repository';
import { clip, describeDocument, loadPageImages } from './model-input';

const EXTRACT_TEXT_LIMIT = 20000;
const EXTRACT_MAX_TOKENS = 4000;

function joinUnique(previous: string | null, next: string): string {
  const parts = previous ? previous.split(',') : [];
  return (parts.includes(next) ? parts : [...parts, next]).join(',');
}

/**
 * `processing.extract` (Feature004 §4 step 3, ADR-0007): reads the page images with the vision
 * model and writes a draft Record whose every structured field has a page and a quote.
 */
@Injectable()
export class ExtractService {
  private readonly logger = new Logger(ExtractService.name);

  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly documents: DocumentRepository,
    private readonly sources: SourceRepository,
    private readonly records: RecordRepository,
    private readonly storage: StorageService,
    private readonly ai: AiCallService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly events: EventEmitter2,
  ) {}

  /** Safe to run again: an item that already has a record is left alone. */
  async run(intakeItemId: string): Promise<void> {
    const item = await this.intake.findById(intakeItemId);
    if (!item || item.status !== 'in_processing' || item.recordId) {
      this.logger.warn({ message: 'extract skipped: item is not waiting', intakeItemId });
      return;
    }
    const label = item.triageLabel;
    if (!label || !isContentType(label)) {
      await this.fail(item, 'not_extractable');
      return;
    }
    const document = item.documentId ? await this.documents.findById(item.documentId) : null;
    if (!document || document.pageImageKeys.length === 0) {
      await this.fail(item, 'no_pages');
      return;
    }
    const source = document.sourceId ? await this.sources.findById(document.sourceId) : null;
    const pageCount = document.pageImageKeys.length;
    const images = await loadPageImages(
      this.storage,
      document,
      this.config.processing.renderMaxPages,
    );
    const text = [
      describeDocument(document, source?.name ?? null, [
        `Triage reason: ${item.triageReason ?? ''}`,
      ]),
      item.rawText ? `\nPage text (page 1):\n${clip(item.rawText, EXTRACT_TEXT_LIMIT)}` : '',
    ].join('\n');
    const model = this.config.processing.modelExtract;

    let result;
    try {
      result = await this.ai.run(
        {
          task: 'extract',
          model,
          system: extractPrompt(label),
          text,
          images,
          maxTokens: EXTRACT_MAX_TOKENS,
        },
        extractSchema,
      );
    } catch (error) {
      if (!(error instanceof AiOutputInvalidError)) throw error;
      await this.intake.update(item.id, {
        promptVersion: joinUnique(item.promptVersion, EXTRACT_PROMPT_VERSION),
        model: joinUnique(item.model, model),
        tokensIn: (item.tokensIn ?? 0) + error.tokensIn,
        tokensOut: (item.tokensOut ?? 0) + error.tokensOut,
      });
      await this.fail(item, error.code);
      return;
    }

    const { data } = result;
    // HTML text is checked against the quote; a PDF has no trusted text (ADR-0005).
    const cleaned = cleanFields(data.fields, label, pageCount, item.rawText);
    if (cleaned.dropped.length > 0) {
      this.logger.warn({
        message: 'extracted fields dropped',
        intakeItemId: item.id,
        dropped: cleaned.dropped,
      });
    }
    const evidence: NewEvidence[] = cleaned.kept.map((field) => ({
      fieldName: field.fieldName,
      value: field.value as NewEvidence['value'],
      pageNumber: field.pageNumber,
      quote: field.quote,
    }));

    const recordId = randomUUID();
    await this.records.createDraft(
      {
        id: recordId,
        // Stored once, never recomputed (ARCHITECTURE gotcha); the id suffix keeps it unique.
        slug: `${slugify(data.titleHi, 70) || 'record'}-${recordId.slice(0, 8)}`,
        contentType: label,
        pillar: PILLAR_BY_TYPE[label],
        scope: scopeOf(item),
        issuingBody: data.issuingBody,
        tags: data.tags,
        titleHi: data.titleHi,
        summaryHi: data.summaryHi,
        whatToDoHi: data.whatToDoHi,
        suggestedAudiences: data.audiences,
        suggestedAreas: data.areas,
        visualPotential: data.visualPotential,
      },
      evidence,
      {
        intakeItemId: item.id,
        documentId: document.id,
        sourceId: source?.id ?? null,
        tier: source?.tier ?? null,
        intakeUpdate: {
          tokensIn: (item.tokensIn ?? 0) + result.tokensIn,
          tokensOut: (item.tokensOut ?? 0) + result.tokensOut,
          promptVersion: joinUnique(item.promptVersion, EXTRACT_PROMPT_VERSION),
          model: joinUnique(item.model, model),
        },
      },
    );
    const event = new RecordDraftedEvent(recordId, item.id);
    this.events.emit(event.name, event);
  }

  private async fail(item: IntakeItem, reason: string): Promise<void> {
    await this.intake.update(item.id, { status: 'failed', error: reason });
    const event = new IntakeItemFailedEvent(item.id, 'extract', reason);
    this.events.emit(event.name, event);
  }
}

function scopeOf(item: IntakeItem): 'city' | 'city_area' | 'up_state' | 'national' {
  const relevance = item.localRelevance;
  return relevance && relevance !== 'none' ? relevance : 'city';
}
