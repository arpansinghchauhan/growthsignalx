import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { QueueService } from '../../../core/queue/queue.service';
import { DedupeService } from '../services/dedupe.service';
import { ScoreJob } from './score.job';

export interface DedupeJobData {
  recordId: string;
}

/** `processing.dedupe` (Feature004 §4 step 5): idempotent by (record, step); then queues scoring. */
@Injectable()
export class DedupeJob extends BaseJob<DedupeJobData> {
  readonly name = 'processing.dedupe';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(
    private readonly dedupe: DedupeService,
    private readonly queue: QueueService,
    private readonly scoreJob: ScoreJob,
  ) {
    super();
  }

  idempotencyKey({ recordId }: DedupeJobData): string {
    return `${recordId}:dedupe`;
  }

  async handle({ recordId }: DedupeJobData): Promise<void> {
    const surviving = await this.dedupe.run(recordId);
    if (surviving) await this.queue.enqueue(this.scoreJob, { recordId: surviving });
  }
}
