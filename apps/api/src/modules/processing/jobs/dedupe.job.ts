import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { QueueService } from '../../../core/queue/queue.service';
import { IntakeItemRepository } from '../repositories/intake-item.repository';
import { DedupeService } from '../services/dedupe.service';
import { PiiJob } from './pii.job';
import { ScoreJob } from './score.job';

export interface DedupeJobData {
  recordId: string;
}

/**
 * `processing.dedupe` (Feature004 §4 step 5): idempotent by (record, step). A record that stays itself goes on to
 * scoring. A record folded into an older one does not: the survivor now holds more evidence and more source
 * documents than its personal-data check read, so it is checked again (all its documents) and only that new
 * complete check lets it advance.
 */
@Injectable()
export class DedupeJob extends BaseJob<DedupeJobData> {
  readonly name = 'processing.dedupe';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(
    private readonly dedupe: DedupeService,
    private readonly queue: QueueService,
    private readonly scoreJob: ScoreJob,
    private readonly piiJob: PiiJob,
    private readonly intake: IntakeItemRepository,
  ) {
    super();
  }

  idempotencyKey({ recordId }: DedupeJobData): string {
    return `${recordId}:dedupe`;
  }

  async handle({ recordId }: DedupeJobData): Promise<void> {
    const outcome = await this.dedupe.run(recordId);
    if (!outcome) return;
    if (!outcome.merged) {
      await this.queue.enqueue(this.scoreJob, { recordId: outcome.recordId });
      return;
    }
    // The merge is committed and the duplicate is gone, so a retry of THIS job cannot find it again. If queueing the
    // re-check fails here, the survivor is left uncertified and the privacy sweeper (PiiRecheckSweeperService) queues it.
    const items = await this.intake.findByRecordId(outcome.recordId);
    const checkable = items.find((row) => row.documentId !== null);
    // With no document to read, the survivor cannot be certified and so never advances.
    if (!checkable)
      throw new Error(`merged record ${outcome.recordId} has no source document to re-check`);
    await this.queue.enqueue(this.piiJob, {
      intakeItemId: checkable.id,
      recordId: outcome.recordId,
      recordVersion: outcome.version,
    });
  }
}
