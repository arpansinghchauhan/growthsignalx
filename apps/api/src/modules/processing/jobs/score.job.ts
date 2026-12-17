import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { ScoreService } from '../services/score.service';

export interface ScoreJobData {
  recordId: string;
}

/** `processing.score` (Feature004 §4 step 6): score, lane and availability of one record. */
@Injectable()
export class ScoreJob extends BaseJob<ScoreJobData> {
  readonly name = 'processing.score';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly score: ScoreService) {
    super();
  }

  idempotencyKey({ recordId }: ScoreJobData): string {
    return `${recordId}:score`;
  }

  async handle({ recordId }: ScoreJobData): Promise<void> {
    await this.score.run(recordId);
  }
}
