import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { isCorrigendum, matchReason, type DedupeFacts } from '../dedupe/matching';
import { RecordDedupedEvent } from '../events/processing-events';
import {
  isPiiCertified,
  RecordPipelineRepository,
  type PipelineRecord,
} from '../repositories/record-pipeline.repository';

function textOf(record: PipelineRecord, field: string): string | null {
  const value = record.evidence.find((row) => row.fieldName === field)?.value;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function factsOf(record: PipelineRecord): DedupeFacts {
  return {
    issuingBody: record.issuingBody,
    titleHi: record.titleHi,
    officialLink: textOf(record, 'officialLink'),
    lastDate: textOf(record, 'lastDate'),
    opensOn: textOf(record, 'opensOn'),
    eventDate: textOf(record, 'eventDate'),
  };
}

/** Two records of one body are the same notice only within one scope and, for city scopes, one city. */
export function sameScope(a: PipelineRecord, b: PipelineRecord): boolean {
  if (a.scope !== b.scope) return false;
  if (a.scope !== 'city' && a.scope !== 'city_area') return true;
  const cities = new Set(a.sources.map((row) => row.source.cityId).filter(Boolean));
  return b.sources.some((row) => row.source.cityId && cities.has(row.source.cityId));
}

/**
 * An editor is on the record (live lock) or has put work into it (Feature005 §5): neither merged
 * away nor merged into. A record only looked at is free again when the lock lapses.
 */
function underReview(record: PipelineRecord, now: Date): boolean {
  if (record.lifecycle !== 'in_review') return false;
  return (
    (record.lockedUntil !== null && record.lockedUntil > now) ||
    record.evidence.some((row) => row.verified || row.extractedBy === 'editor')
  );
}

export interface DedupeOutcome {
  /** The record the pipeline continues with. */
  recordId: string;
  /** True when the record was folded into `recordId`: that record must be checked again before it advances. */
  merged: boolean;
  /** The survivor's version after the merge (what its new personal-data check will certify). */
  version: number;
}

/**
 * `processing.dedupe` (Feature004 §4 step 5). A new draft that matches an older record is folded
 * into it as a supporting source and does not become a second record. Returns the id of the record
 * the pipeline continues with.
 */
@Injectable()
export class DedupeService {
  private readonly logger = new Logger(DedupeService.name);

  constructor(
    private readonly records: RecordPipelineRepository,
    private readonly events: EventEmitter2,
  ) {}

  async run(recordId: string): Promise<DedupeOutcome | null> {
    const record = await this.records.find(recordId);
    if (!record) {
      // Already folded into another record by an earlier run, or removed.
      this.logger.warn({ message: 'dedupe skipped: record not found', recordId });
      return null;
    }
    // Privacy before dedupe: only a complete personal-data check made at the record's current version
    // lets it advance. A failed, incomplete or stale check leaves it where it is.
    if (!isPiiCertified(record)) {
      this.logger.warn({ message: 'dedupe skipped: personal-data check not complete', recordId });
      return null;
    }
    if (underReview(record, new Date())) {
      return { recordId: record.id, merged: false, version: record.version };
    }
    const facts = factsOf(record);
    const candidates = await this.records.findCandidates(
      record.id,
      record.issuingBody,
      facts.officialLink,
    );
    for (const candidate of candidates) {
      // A corrigendum for a record being reviewed stays its own draft, where the editor can see it.
      if (underReview(candidate, new Date())) continue;
      const reason = matchReason(factsOf(candidate), facts);
      if (!reason) continue;
      // A shared body issues similar notices for several cities: only a link is city-proof.
      if (reason === 'title_and_dates' && !sameScope(candidate, record)) continue;
      // Only a candidate of the same content type is the same notice.
      if (candidate.contentType !== record.contentType) continue;
      const correction = isCorrigendum(record.titleHi, record.summaryHi);
      const outcome = await this.records.mergeDuplicate(
        candidate,
        { id: record.id, version: record.version },
        correction,
      );
      this.logger.log({
        message: 'record folded into an existing record',
        recordId: record.id,
        targetId: candidate.id,
        reason,
        correction,
        pendingCorrection: outcome.pendingCorrection,
      });
      const event = new RecordDedupedEvent(
        candidate.id,
        record.id,
        correction,
        outcome.pendingCorrection,
        record.id,
      );
      this.events.emit(event.name, event);
      return { recordId: candidate.id, merged: true, version: outcome.targetVersion };
    }
    return { recordId: record.id, merged: false, version: record.version };
  }
}
