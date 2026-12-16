import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { StorageService } from '../../../core/storage/storage.service';
import { slugify } from '../../../shared/utils/slug';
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

/** The check could not be finished. Stripping was still saved and the flags set; nothing advances. */
export class PiiIncompleteError extends Error {
  constructor(readonly reason: string) {
    super(`pii check incomplete: ${reason}`);
  }
}

/**
 * `processing.pii` (Feature004 §4 step 4): regex plus a model read of the page images find
 * personal data; every record field and the page text are stripped of it, and both flags are
 * set. The record is marked checked (`piiCheckedVersion`) only when the check is complete: a valid
 * model answer, every page read, no contradiction. Otherwise the step fails closed: stripping and
 * flags are saved, the record stays unchecked and the job throws so the queue retries.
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
    let incomplete: string | null;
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
      incomplete = coverageGap(document, images.length);
      // A model that lists values but says there are none contradicts itself.
      if (!incomplete && !result.data.containsPersonalData && listedValues.length > 0) {
        incomplete = 'contradictory_model_answer';
      }
    } catch (error) {
      if (!(error instanceof AiOutputInvalidError)) throw error;
      incomplete = 'model_output_invalid';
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
    const titleHi = scrub(record.titleHi);
    const update: PiiUpdate = {
      titleHi,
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

    // A model that flags personal data but names nothing is unusable, even when the patterns
    // found numbers: that does not show the names on the page were read.
    if (!incomplete && modelSaysPersonal && listedValues.length === 0) {
      incomplete = 'model_flagged_without_values';
    }

    // A draft never published gets its readable slug only after a complete check, from the
    // stripped title; when the title held personal data, or the check is incomplete, the slug is
    // opaque. A published URL is never rewritten.
    const rewritable = record.publishedAt === null && record.lifecycle === 'draft';
    if (rewritable) {
      const base = incomplete !== null || titleHi !== record.titleHi ? '' : slugify(titleHi, 70);
      update.slug = `${base || 'record'}-${record.id.slice(0, 8)}`;
    }
    const slug = update.slug ?? record.slug;
    if (!rewritable && slugCarriesPersonalData(slug, listedValues))
      incomplete ??= 'published_slug_unsafe';

    const flagged = found || modelSaysPersonal || incomplete !== null;
    update.hasPersonalDataRisk = flagged || record.hasPersonalDataRisk;

    // Nothing is written unless the stripped output is clean: a retry beats a leak.
    if (
      !isClean(update, rawText, listedValues) ||
      (rewritable && slugCarriesPersonalData(slug, listedValues))
    ) {
      throw new Error('pii: personal data still present after stripping');
    }

    // One transaction: stripped state, flags, document flag and the completion marker together.
    await this.records.applyPii(record.id, update, {
      expected: {
        version: record.version,
        lifecycle: record.lifecycle,
        publishedAt: record.publishedAt,
      },
      documentId: document.id,
      flagDocument: flagged,
      intakeItemId: item.id,
      intakeUpdate: {
        rawText,
        promptVersion: joinUnique(item.promptVersion, PII_PROMPT_VERSION),
        model: joinUnique(item.model, model),
        tokensIn: (item.tokensIn ?? 0) + tokensIn,
        tokensOut: (item.tokensOut ?? 0) + tokensOut,
        error: incomplete ? `pii_incomplete:${incomplete}` : null,
      },
      complete: incomplete === null,
    });
    this.logger.log({
      message: incomplete ? 'pii incomplete' : 'pii checked',
      intakeItemId,
      recordId: record.id,
      flagged,
      incomplete,
      evidenceRemoved: evidenceDeleteIds.length,
      evidenceRedacted: evidenceQuotes.length,
    });
    // No success event and no completion unless the check finished; the queue retries.
    if (incomplete) throw new PiiIncompleteError(incomplete);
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

/** Why the model read cannot be trusted to cover the document, or null when it does. */
function coverageGap(
  document: { pageImageKeys: string[]; pageCount: number | null },
  imagesRead: number,
): string | null {
  const pages = Math.max(document.pageImageKeys.length, document.pageCount ?? 0);
  if (pages === 0 || imagesRead === 0) return 'no_pages_read';
  return imagesRead < pages ? 'pages_not_covered' : null;
}

/** The readable slug, or an opaque one, must carry neither a number nor a listed name. */
function slugCarriesPersonalData(slug: string, listedValues: readonly string[]): boolean {
  if (hasPersonalData(slug.replace(/-[0-9a-f]{8}$/, ''), listedValues)) return true;
  return listedValues.some((value) => {
    const part = slugify(value, 70);
    return part.length >= 3 && slug.includes(part);
  });
}
