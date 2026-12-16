import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { StorageService } from '../../../core/storage/storage.service';
import { DocumentRepository } from '../../collection/repositories/document.repository';
import { AiCallService, AiOutputInvalidError } from '../ai/ai-call.service';
import { PII_PROMPT_VERSION, piiPrompt } from '../ai/prompt-loader';
import { piiSchema } from '../ai/schemas';
import { IntakeItemFailedEvent, PiiCheckedEvent } from '../events/processing-events';
import { IntakeItemRepository } from '../repositories/intake-item.repository';
import {
  RecordRepository,
  type PiiUpdate,
  type RecordForPii,
} from '../repositories/record.repository';
import { hasPersonalData, jsonHasPersonalData, redactText } from '../pii/personal-data';
import { describeDocument, joinUnique, loadPageImages } from './model-input';

const PII_MAX_TOKENS = 4000;

/**
 * `processing.pii` (Feature004 §4 step 4): regex plus a model read of the page images find
 * personal data; every record field and the page text are stripped of it, and both flags are
 * set. When the model cannot be read the step fails closed: flags set, regex stripping only.
 */
@Injectable()
export class PiiService {
  private readonly logger = new Logger(PiiService.name);

  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly documents: DocumentRepository,
    private readonly records: RecordRepository,
    private readonly storage: StorageService,
    private readonly ai: AiCallService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly events: EventEmitter2,
  ) {}

  /** Safe to run again: stripped text has nothing left to strip, and flags only go up. */
  async run(intakeItemId: string): Promise<void> {
    const item = await this.intake.findById(intakeItemId);
    if (!item?.recordId || !item.documentId) {
      this.logger.warn({ message: 'pii skipped: item has no record', intakeItemId });
      return;
    }
    const [record, document] = await Promise.all([
      this.records.findForPii(item.recordId),
      this.documents.findById(item.documentId),
    ]);
    if (!record || !document) {
      await this.fail(intakeItemId, 'record_or_document_missing');
      return;
    }

    let listedValues: string[] = [];
    let modelSaysPersonal = false;
    let unreadable = false;
    let tokensIn: number;
    let tokensOut: number;
    const model = this.config.processing.modelTriage;
    try {
      const images = await loadPageImages(
        this.storage,
        document,
        this.config.processing.renderMaxPages,
      );
      const result = await this.ai.run(
        {
          task: 'pii',
          model,
          system: piiPrompt(),
          text: describeDocument(document, null),
          images,
          maxTokens: PII_MAX_TOKENS,
        },
        piiSchema,
      );
      listedValues = result.data.personalValues;
      modelSaysPersonal = result.data.containsPersonalData || listedValues.length > 0;
      tokensIn = result.tokensIn;
      tokensOut = result.tokensOut;
    } catch (error) {
      if (!(error instanceof AiOutputInvalidError)) throw error;
      unreadable = true;
      tokensIn = error.tokensIn;
      tokensOut = error.tokensOut;
      this.logger.warn({ message: 'pii model unreadable: failing closed', intakeItemId });
    }

    const scrub = (text: string): string => redactText(text, listedValues).text;
    const scrubOptional = (text: string | null): string | null =>
      text === null ? null : scrub(text);
    const evidenceQuotes: PiiUpdate['evidenceQuotes'] = [];
    const evidenceDeleteIds: string[] = [];
    let found = false;
    for (const row of record.evidence) {
      if (jsonHasPersonalData(row.value, listedValues)) {
        evidenceDeleteIds.push(row.id);
        found = true;
      } else if (hasPersonalData(row.quote, listedValues)) {
        evidenceQuotes.push({ id: row.id, quote: scrub(row.quote) });
        found = true;
      }
    }
    const update: PiiUpdate = {
      titleHi: scrub(record.titleHi),
      summaryHi: scrubOptional(record.summaryHi),
      whatToDoHi: scrubOptional(record.whatToDoHi),
      issuingBody: scrubOptional(record.issuingBody),
      tags: record.tags.map(scrub),
      suggestedAudiences: record.suggestedAudiences.map(scrub),
      suggestedAreas: record.suggestedAreas.map(scrub),
      hasPersonalDataRisk: false,
      evidenceQuotes,
      evidenceDeleteIds,
    };
    const rawText = item.rawText === null ? null : scrub(item.rawText);
    found ||= recordTextChanged(record, update) || rawText !== item.rawText;
    const flagged = found || modelSaysPersonal || unreadable;
    update.hasPersonalDataRisk = flagged || record.hasPersonalDataRisk;

    // Nothing is written unless the stripped output is clean: a retry beats a leak.
    if (!isClean(update, rawText, listedValues)) {
      throw new Error('pii: personal data still present after stripping');
    }

    if (flagged) await this.documents.markContainsPersonalData(document.id);
    await this.records.applyPii(record.id, update);
    await this.intake.update(item.id, {
      rawText,
      promptVersion: joinUnique(item.promptVersion, PII_PROMPT_VERSION),
      model: joinUnique(item.model, model),
      tokensIn: (item.tokensIn ?? 0) + tokensIn,
      tokensOut: (item.tokensOut ?? 0) + tokensOut,
    });
    this.logger.log({
      message: 'pii checked',
      intakeItemId,
      recordId: record.id,
      flagged,
      unreadable,
      evidenceRemoved: evidenceDeleteIds.length,
      evidenceRedacted: evidenceQuotes.length,
    });
    const event = new PiiCheckedEvent(record.id, item.id, update.hasPersonalDataRisk);
    this.events.emit(event.name, event);
  }

  private async fail(intakeItemId: string, reason: string): Promise<void> {
    const event = new IntakeItemFailedEvent(intakeItemId, 'pii', reason);
    this.events.emit(event.name, event);
  }
}

function recordTextChanged(before: RecordForPii, after: PiiUpdate): boolean {
  return (
    before.titleHi !== after.titleHi ||
    before.summaryHi !== after.summaryHi ||
    before.whatToDoHi !== after.whatToDoHi ||
    before.issuingBody !== after.issuingBody ||
    before.tags.join('\n') !== after.tags.join('\n') ||
    before.suggestedAudiences.join('\n') !== after.suggestedAudiences.join('\n') ||
    before.suggestedAreas.join('\n') !== after.suggestedAreas.join('\n')
  );
}

function isClean(update: PiiUpdate, rawText: string | null, listedValues: string[]): boolean {
  const texts = [
    update.titleHi,
    update.summaryHi,
    update.whatToDoHi,
    update.issuingBody,
    rawText,
    ...update.tags,
    ...update.suggestedAudiences,
    ...update.suggestedAreas,
    ...update.evidenceQuotes.map((row) => row.quote),
  ];
  return texts.every((text) => text === null || !hasPersonalData(text, listedValues));
}
