import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Document, IntakeItem } from '../../../core/database/generated/client';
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
  PiiStaleSnapshotError,
  RecordRepository,
  type PiiPin,
  type PiiUpdate,
  type RecordForPii,
} from '../repositories/record.repository';
import { hasPersonalData, jsonHasPersonalData, redactText } from '../pii/personal-data';
import { PII_MAX_ATTEMPTS } from '../repositories/record-pipeline.repository';
import { describeDocument, joinUnique, loadPageImages } from './model-input';

const PII_MAX_TOKENS = 4000;

/** The check could not be finished. Stripping was still saved and the flags set; nothing advances. */
export class PiiIncompleteError extends Error {
  constructor(
    readonly reason: string,
    /** No retry can change the outcome (or the attempts are used up): the queue must stop. */
    readonly terminal: boolean = false,
  ) {
    super(`pii check incomplete: ${reason}`);
  }
}

/** What a queued job was started for; a mismatch makes the job a no-op. */
export interface PiiExpected {
  recordId?: string;
  recordVersion?: number;
}

/** The run failed before anything was saved. `terminal`: the attempts at this record version are used up, so the queue must stop. */
export class PiiFailedError extends Error {
  constructor(
    readonly failure: unknown,
    readonly terminal: boolean,
  ) {
    super(failure instanceof Error ? failure.message : 'pii check failed');
  }
}

/** Outcomes a retry cannot change: they are terminal at once and routed to an editor. */
const DETERMINISTIC_REASONS = new Set(['published_content_needs_review', 'published_slug_unsafe']);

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

  /**
   * Safe to run again: stripped text has nothing left to strip, and flags only go up. One run
   * checks the WHOLE record: every intake item that points at it (a merged record has several
   * source documents), so the certificate covers all of them or none.
   */
  async run(intakeItemId: string, expected: PiiExpected = {}): Promise<void> {
    const item = await this.intake.findById(intakeItemId);
    if (!item?.recordId || !item.documentId) {
      this.logger.warn({ message: 'pii skipped: item has no record', intakeItemId });
      return;
    }
    // The identity the job was queued for: an intake item that now belongs to another record (a merge relinked it) is not this job's.
    if (expected.recordId !== undefined && expected.recordId !== item.recordId) {
      this.logger.log({
        message: 'pii skipped: intake item is linked to another record now',
        intakeItemId,
      });
      return;
    }
    const record = await this.records.findForPii(item.recordId);
    if (!record) {
      await this.fail(intakeItemId, 'record_or_document_missing');
      return;
    }
    // Work that is already done or obsolete costs no model call: a record certified at its current version needs nothing, and a
    // job queued for an older version is superseded by the check of the current one (queued by the merge or the sweeper).
    if (record.piiCheckedAt !== null && record.piiCheckedVersion === record.version) {
      this.logger.log({
        message: 'pii skipped: already certified at the current version',
        intakeItemId,
      });
      return;
    }
    if (expected.recordVersion !== undefined && expected.recordVersion !== record.version) {
      this.logger.log({
        message: 'pii skipped: job is for an obsolete record version',
        intakeItemId,
        queuedFor: expected.recordVersion,
        current: record.version,
      });
      return;
    }
    // Reserve an attempt BEFORE any document or model work, under the record lock. Duplicate and concurrent jobs of any producer are
    // serialized here, a terminal version is refused here, and everything after is pinned to (record, version, attempt).
    const reservation = await this.records.reserveAttempt(
      record.id,
      item.id,
      record.version,
      PII_MAX_ATTEMPTS,
    );
    if (reservation.status !== 'reserved') {
      this.logger.log({
        message:
          reservation.status === 'terminal'
            ? 'pii skipped: attempts at this record version are used up'
            : 'pii skipped: the record or its link changed before the attempt was reserved',
        intakeItemId,
        recordId: record.id,
        version: record.version,
      });
      return;
    }
    const pin: PiiPin = {
      recordId: record.id,
      version: record.version,
      attempt: reservation.attempt,
    };
    try {
      await this.check(item, record, pin);
    } catch (error) {
      if (error instanceof PiiIncompleteError || error instanceof PiiStaleSnapshotError)
        throw error;
      // A failure before anything was saved is charged to the PINNED record and version only; if the record has moved on, it is a no-op.
      const reason = (error instanceof Error ? error.name : 'error').replace(/[^A-Za-z0-9_]/g, '_');
      await this.records
        .recordPiiOutcome(pin, { kind: 'failed', reason, attempts: pin.attempt })
        .catch((failure: unknown) =>
          this.logger.error({
            message: 'could not record a pii failure',
            recordId: pin.recordId,
            error: (failure as Error).message,
          }),
        );
      throw new PiiFailedError(error, pin.attempt >= PII_MAX_ATTEMPTS);
    }
  }

  private async check(item: IntakeItem, record: RecordForPii, pin: PiiPin): Promise<void> {
    const intakeItemId = item.id;
    const siblings = (await this.intake.findByRecordId(record.id)).filter(
      (row) => row.documentId !== null,
    );
    if (!siblings.some((row) => row.id === item.id)) siblings.unshift(item);
    const sources: { item: typeof item; document: Document }[] = [];
    for (const row of siblings) {
      const found = row.documentId ? await this.documents.findById(row.documentId) : null;
      if (found) sources.push({ item: row, document: found });
    }
    // Full coverage: a document the record rests on through its sources or its evidence is read too, even when no
    // intake item links to it (a merge can bring in a source whose intake link was never made).
    const covered = new Set(sources.map((source) => source.document.id));
    const extra: Document[] = [];
    let missingExtra = false;
    for (const id of record?.sourceDocumentIds ?? []) {
      if (covered.has(id)) continue;
      const found = await this.documents.findById(id);
      if (found) extra.push(found);
      else missingExtra = true;
    }
    if (sources.length !== siblings.length || missingExtra) {
      // Terminal and durable: retrying cannot bring a document back, and the sweeper must not requeue it at this version.
      await this.records.recordPiiOutcome(pin, {
        kind: 'failed',
        reason: 'record_or_document_missing',
        attempts: PII_MAX_ATTEMPTS,
      });
      await this.fail(intakeItemId, 'record_or_document_missing');
      return;
    }

    const model = this.config.processing.modelTriage;
    const listedValues: string[] = [];
    let modelSaysPersonal = false;
    let incomplete: string | null = null;
    const perItem = new Map<string, { tokensIn: number; tokensOut: number }>();
    for (const source of sources) {
      const read = await this.read(source.document, model, source.item.id);
      for (const value of read.listedValues)
        if (!listedValues.includes(value)) listedValues.push(value);
      modelSaysPersonal ||= read.modelSaysPersonal;
      incomplete ??= read.incomplete;
      perItem.set(source.item.id, { tokensIn: read.tokensIn, tokensOut: read.tokensOut });
    }
    let extraIn = 0;
    let extraOut = 0;
    for (const document of extra) {
      const read = await this.read(document, model, item.id);
      for (const value of read.listedValues)
        if (!listedValues.includes(value)) listedValues.push(value);
      modelSaysPersonal ||= read.modelSaysPersonal;
      incomplete ??= read.incomplete;
      extraIn += read.tokensIn;
      extraOut += read.tokensOut;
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
    const rawTexts = new Map(
      sources.map((source) => [
        source.item.id,
        source.item.rawText === null ? null : scrub(source.item.rawText),
      ]),
    );
    found ||= recordTextChanged(record, update);
    for (const source of sources) found ||= rawTexts.get(source.item.id) !== source.item.rawText;

    // A draft never published gets its readable slug only after a complete check, from the
    // stripped title; when the title held personal data, or the check is incomplete, the slug is
    // opaque. A published URL is never rewritten.
    const rewritable =
      record.publishedAt === null &&
      (record.lifecycle === 'draft' || record.lifecycle === 'in_review');
    if (rewritable) {
      const base = incomplete !== null || titleHi !== record.titleHi ? '' : slugify(titleHi, 70);
      update.slug = `${base || 'record'}-${record.id.slice(0, 8)}`;
    }
    const slug = update.slug ?? record.slug;
    if (!rewritable && slugCarriesPersonalData(slug, listedValues))
      incomplete ??= 'published_slug_unsafe';

    // A published or ever-published record: its public text, evidence and slug change only through Feature005's editor flow
    // (GSX-31). If the check would change any of it, nothing public is written and the check fails closed for an editor.
    const frozen = record.publishedAt !== null || record.lifecycle === 'published';
    if (frozen) {
      const publicChange =
        evidenceDeleteIds.length > 0 ||
        evidenceQuotes.length > 0 ||
        recordTextChanged(record, update);
      if (publicChange) incomplete ??= 'published_content_needs_review';
    }

    const flagged = found || modelSaysPersonal || incomplete !== null;
    update.hasPersonalDataRisk = flagged || record.hasPersonalDataRisk;

    // Deterministic outcomes are terminal at once; otherwise the attempt number was reserved before the model ran.
    const attempts = incomplete
      ? DETERMINISTIC_REASONS.has(incomplete)
        ? PII_MAX_ATTEMPTS
        : pin.attempt
      : 0;

    // Nothing is written unless the stripped output is clean: a retry beats a leak.
    const cleanTexts = [...rawTexts.values()];
    if (
      !cleanTexts.every((text) => isClean(update, text, listedValues)) ||
      (rewritable && slugCarriesPersonalData(slug, listedValues))
    ) {
      throw new Error('pii: personal data still present after stripping');
    }

    // One transaction: stripped state, flags, document flags and the completion marker together.
    await this.records.applyPii(record.id, update, {
      expected: {
        version: record.version,
        updatedAt: record.updatedAt,
        lifecycle: record.lifecycle,
        publishedAt: record.publishedAt,
      },
      documentIds: [...sources.map((source) => source.document.id), ...extra.map((doc) => doc.id)],
      flagDocuments: flagged,
      intakeUpdates: sources.map((source) => {
        const tokens = perItem.get(source.item.id) ?? { tokensIn: 0, tokensOut: 0 };
        return {
          intakeItemId: source.item.id,
          data: {
            rawText: rawTexts.get(source.item.id) ?? null,
            promptVersion: joinUnique(source.item.promptVersion, PII_PROMPT_VERSION),
            model: joinUnique(source.item.model, model),
            // Tokens of documents that have no intake item of their own are booked on the item that triggered the check.
            tokensIn:
              (source.item.tokensIn ?? 0) +
              tokens.tokensIn +
              (source.item.id === item.id ? extraIn : 0),
            tokensOut:
              (source.item.tokensOut ?? 0) +
              tokens.tokensOut +
              (source.item.id === item.id ? extraOut : 0),
          },
        };
      }),
      complete: incomplete === null,
      contentFrozen: frozen,
      outcome: incomplete ? { reason: incomplete, attempts } : null,
    });
    this.logger.log({
      message: incomplete ? 'pii incomplete' : 'pii checked',
      intakeItemId,
      recordId: record.id,
      documents: sources.length,
      flagged,
      incomplete,
      evidenceRemoved: evidenceDeleteIds.length,
      evidenceRedacted: evidenceQuotes.length,
    });
    // No success event and no completion unless the check finished; the queue retries.
    if (incomplete) throw new PiiIncompleteError(incomplete, attempts >= PII_MAX_ATTEMPTS);
    const event = new PiiCheckedEvent(record.id, item.id, update.hasPersonalDataRisk);
    this.events.emit(event.name, event);
  }

  /** One model read of one source document's page images. */
  private async read(
    document: Document,
    model: string,
    intakeItemId: string,
  ): Promise<{
    listedValues: string[];
    modelSaysPersonal: boolean;
    incomplete: string | null;
    tokensIn: number;
    tokensOut: number;
  }> {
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
      const listedValues = result.data.personalValues;
      let incomplete = coverageGap(document, images.length);
      // A model that lists values but says there are none contradicts itself.
      if (!incomplete && !result.data.containsPersonalData && listedValues.length > 0) {
        incomplete = 'contradictory_model_answer';
      }
      // A model that flags personal data in THIS document but names nothing is unusable, even when another document of the
      // record listed values or the patterns found numbers: that does not show the names on this page were read. It is
      // judged per document, so one source can never mask another.
      if (!incomplete && result.data.containsPersonalData && listedValues.length === 0) {
        incomplete = 'model_flagged_without_values';
      }
      return {
        listedValues,
        modelSaysPersonal: result.data.containsPersonalData || listedValues.length > 0,
        incomplete,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      };
    } catch (error) {
      if (!(error instanceof AiOutputInvalidError)) throw error;
      this.logger.warn({ message: 'pii model unreadable: failing closed', intakeItemId });
      return {
        listedValues: [],
        modelSaysPersonal: false,
        incomplete: 'model_output_invalid',
        tokensIn: error.tokensIn,
        tokensOut: error.tokensOut,
      };
    }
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
