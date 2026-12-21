import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import type { Edition } from '../../../core/database/generated/client';
import { EditionRepository } from '../../editions/repositories/edition.repository';
import { AiCallService, AiOutputInvalidError } from '../ai/ai-call.service';
import type { AiRequest } from '../ai/ai-client';
import { editionizePrompt } from '../ai/prompt-loader';
import { editionizeSchema, type EditionizeAnswer } from '../ai/schemas';
import {
  bannedWordsIn,
  isSupported,
  type CopySentence,
  type EvidenceFact,
} from '../editionize/copy-checks';
import { redactText } from '../pii/personal-data';
import {
  EditionCopyRepository,
  isReplaceable,
  type DraftCopy,
  type EditionizeRecord,
} from '../repositories/edition-copy.repository';
import { isPiiCertified } from '../repositories/record-pipeline.repository';

const EDITIONIZE_MAX_TOKENS = 4000;

type CopyText = Pick<DraftCopy, 'title' | 'summary' | 'whyItMatters' | 'whatToDo'>;

const NO_COPY: CopyText = { title: null, summary: null, whyItMatters: null, whatToDo: null };

/** Keeps only the sentences the record's evidence supports (Feature004 §4 step 6a). */
function supportedCopy(
  answer: EditionizeAnswer,
  facts: ReadonlyMap<string, EvidenceFact>,
): CopyText {
  const copy = answer.copy;
  if (!answer.fits || !copy) return NO_COPY;
  const join = (sentences: CopySentence[]): string | null =>
    sentences
      .filter((s) => isSupported(s, facts))
      .map((s) => s.text.trim())
      .join(' ') || null;
  return {
    title: copy.title ? join([copy.title]) : null,
    summary: join(copy.summary),
    whyItMatters: join(copy.whyItMatters),
    whatToDo: join(copy.whatToDo),
  };
}

const textsOf = (copy: CopyText): string[] =>
  Object.values(copy).filter((text): text is string => text !== null);

/**
 * `processing.editionize` (Feature004 §4 step 6a, ADR-0010): for each live or drafting-enabled
 * edition, the model suggests whether the record fits and drafts its copy. Code, not the model,
 * decides what is kept: unsupported sentences are dropped, banned words are rewritten once and
 * then flagged in `fitReason`. Copies are always drafts; the editor decides.
 */
@Injectable()
export class EditionizeService {
  private readonly logger = new Logger(EditionizeService.name);

  constructor(
    private readonly copies: EditionCopyRepository,
    private readonly editions: EditionRepository,
    private readonly ai: AiCallService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Safe to run again: it only replaces its own untouched drafts. */
  async run(recordId: string): Promise<void> {
    const record = await this.copies.findRecord(recordId);
    if (!record) {
      this.logger.warn({ message: 'editionize skipped: record not found', recordId });
      return;
    }
    // Privacy first: nothing runs for a record without a current personal-data certificate.
    if (!isPiiCertified(record)) {
      this.logger.warn({
        message: 'editionize skipped: personal-data check not current',
        recordId,
      });
      return;
    }
    if (record.lifecycle === 'rejected') return;
    const { draftEditions } = this.config.processing;
    const targets = (await this.editions.findAll()).filter(
      (edition) => edition.status === 'live' || draftEditions.includes(edition.slug),
    );
    for (const edition of targets) {
      const existing = record.editionCopies.find((copy) => copy.editionId === edition.id);
      if (existing && !isReplaceable(existing)) continue;
      try {
        await this.draft(record, edition);
      } catch (error) {
        if (!(error instanceof AiOutputInvalidError)) throw error;
        this.logger.warn({
          message: 'editionize: no usable model answer',
          recordId,
          edition: edition.slug,
        });
        // An older draft may state facts the record no longer holds: clear it and say so.
        if (existing) {
          await this.copies.saveDraft(record.id, record.version, {
            editionId: edition.id,
            fits: false,
            fitReason: 'CHECK (no usable model answer; write or re-run this copy)',
            ...NO_COPY,
            language: edition.defaultLanguage,
          });
        }
      }
    }
  }

  private request(record: EditionizeRecord, edition: Edition): AiRequest {
    const input = {
      edition: {
        name: edition.nameLatin,
        language: edition.defaultLanguage,
        voice: edition.voice,
        contentTypeWeights: edition.contentTypeWeights,
        bannedWords: edition.bannedWords,
      },
      record: {
        contentType: record.contentType,
        scope: record.scope,
        issuingBody: record.issuingBody,
        suggestedAudiences: record.suggestedAudiences,
        evidence: record.evidence,
      },
    };
    return {
      task: 'editionize',
      model: this.config.processing.modelExtract,
      system: editionizePrompt(),
      text: JSON.stringify(input),
      images: [],
      maxTokens: EDITIONIZE_MAX_TOKENS,
    };
  }

  private async draft(record: EditionizeRecord, edition: Edition): Promise<void> {
    const facts = new Map(record.evidence.map((row) => [row.fieldName, row]));
    const request = this.request(record, edition);
    const first = await this.ai.run(request, editionizeSchema);
    let copy = supportedCopy(first.data, facts);
    let tokensIn = first.tokensIn;
    let tokensOut = first.tokensOut;
    let banned = bannedWordsIn(textsOf(copy), edition.bannedWords);

    if (banned.length > 0) {
      const retry = {
        ...request,
        text: `${request.text}\n\nYour previous copy used banned words: ${banned.join(', ')}. Write it again without them.`,
      };
      try {
        const second = await this.ai.run(retry, editionizeSchema);
        tokensIn += second.tokensIn;
        tokensOut += second.tokensOut;
        const rewritten = supportedCopy(second.data, facts);
        // A rewrite that lost the whole copy is no improvement: keep the first one, flagged.
        if (textsOf(rewritten).length > 0) {
          copy = rewritten;
          banned = bannedWordsIn(textsOf(copy), edition.bannedWords);
        }
      } catch (error) {
        if (!(error instanceof AiOutputInvalidError)) throw error;
      }
    }

    const flags: string[] = [];
    if (banned.length > 0) flags.push(`banned words: ${banned.join(', ')}`);
    if (first.data.fits && textsOf(copy).length === 0) flags.push('no sentence had evidence');
    const reason = redactText(first.data.fitReason).text;
    const saved = await this.copies.saveDraft(record.id, record.version, {
      editionId: edition.id,
      fits: first.data.fits,
      fitReason: flags.length > 0 ? `CHECK (${flags.join('; ')}). ${reason}` : reason,
      ...copy,
      language: edition.defaultLanguage,
    });
    this.logger.log({
      message: saved ? 'edition copy drafted' : 'edition copy left to the editor',
      recordId: record.id,
      edition: edition.slug,
      fits: first.data.fits,
      flagged: flags.length > 0,
      tokensIn,
      tokensOut,
    });
  }
}
