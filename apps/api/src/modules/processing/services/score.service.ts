import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import { istDate } from '../../../shared/utils/dates';
import { FIELDS_BY_TYPE, isContentType } from '../ai/content-types';
import { RecordScoredEvent } from '../events/processing-events';
import {
  isPiiCertified,
  RecordPipelineRepository,
  type PipelineRecord,
} from '../repositories/record-pipeline.repository';
import { attentionScore, availabilityOf, urgencyLane, type ScoringInput } from '../scoring/score';
import { loadScoringConfig, type ScoringConfig } from '../scoring/scoring-config';

// An event date is when something happens, not a window that opens and closes.
const DATE_FIELDS = ['opensOn', 'lastDate', 'effectiveDate'];

function isoDate(record: PipelineRecord, field: string): string | null {
  const value = record.evidence.find((row) => row.fieldName === field)?.value;
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** A content type is "dated" when it can carry an opening, last or effective date; the others are evergreen. */
export function isDatedType(contentType: string): boolean {
  return (
    isContentType(contentType) &&
    Object.keys(FIELDS_BY_TYPE[contentType]).some((field) => DATE_FIELDS.includes(field))
  );
}

export function scoringInputOf(record: PipelineRecord): ScoringInput {
  const amount = record.evidence.find((row) => row.fieldName === 'benefitAmount')?.value;
  return {
    contentType: record.contentType,
    scope: record.scope,
    hasBenefitAmount: typeof amount === 'number' && amount > 0,
    visualPotential: record.visualPotential,
    lastDate: isoDate(record, 'lastDate'),
    eventDate: isoDate(record, 'eventDate'),
    opensOn: isoDate(record, 'opensOn'),
  };
}

/**
 * `processing.score` (Feature004 §4 step 6) and `records.availability` (step 7): the attention
 * score, urgency lane and availability of one record, from the evidence it holds and today's date
 * in IST. Safe to run again: it only writes values derived from the record.
 */
@Injectable()
export class ScoreService {
  private readonly logger = new Logger(ScoreService.name);
  private scoring: ScoringConfig | null = null;

  constructor(
    private readonly records: RecordPipelineRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly events: EventEmitter2,
  ) {}

  /** The clock; tests replace it. */
  now: () => Date = () => new Date();

  private scoringConfig(): ScoringConfig {
    this.scoring ??= loadScoringConfig(this.config.configDir);
    return this.scoring;
  }

  async run(recordId: string): Promise<void> {
    const record = await this.records.find(recordId);
    if (!record) {
      this.logger.warn({ message: 'score skipped: record not found', recordId });
      return;
    }
    // Privacy before score: a record without a complete personal-data check at its current version is not scored.
    if (!isPiiCertified(record)) {
      this.logger.warn({ message: 'score skipped: personal-data check not current', recordId });
      return;
    }
    const today = istDate(this.now());
    const scoring = this.scoringConfig();
    const input = scoringInputOf(record);
    const score = {
      attentionScore: attentionScore(input, today, scoring),
      urgencyLane: urgencyLane(input, today),
      availability: availabilityOf(input, today, scoring, isDatedType(record.contentType)),
    };
    // Re-checked inside the write: if a merge or a personal-data write moved the record meanwhile, nothing is saved or emitted.
    const saved = await this.records.saveScore(record.id, score, record.version);
    if (!saved) {
      this.logger.warn({ message: 'score not saved: record changed since it was read', recordId });
      return;
    }
    const event = new RecordScoredEvent(record.id, score.attentionScore, score.availability);
    this.events.emit(event.name, event);
  }

  /**
   * The nightly pass: every record whose availability can still change. It writes AVAILABILITY only, which depends on the
   * calendar and not on the content, so a record that is waiting for its personal-data check still closes on time and
   * this pass can never score, or emit a score for, an unchecked record.
   */
  async refreshAll(): Promise<number> {
    const ids = await this.records.findDatedIds();
    const today = istDate(this.now());
    const scoring = this.scoringConfig();
    for (const id of ids) {
      const record = await this.records.find(id);
      if (!record) continue;
      const availability = availabilityOf(
        scoringInputOf(record),
        today,
        scoring,
        isDatedType(record.contentType),
      );
      await this.records.saveAvailability(record.id, availability);
    }
    return ids.length;
  }
}
