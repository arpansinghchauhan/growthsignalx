import { Injectable, Logger } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { istDate } from '../../../shared/utils/dates';
import { ScoreService } from '../services/score.service';

export interface AvailabilityJobData {
  /** The IST day this pass belongs to (`YYYY-MM-DD`): two requests for a day are one pass. */
  day: string;
}

export function availabilityDay(instant: Date): string {
  return istDate(instant);
}

/** `records.availability` (Feature004 §4 step 7): the nightly pass over dated records. */
@Injectable()
export class AvailabilityJob extends BaseJob<AvailabilityJobData> {
  private readonly logger = new Logger(AvailabilityJob.name);
  readonly name = 'records.availability';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 300, retryBackoff: true };

  constructor(private readonly score: ScoreService) {
    super();
  }

  idempotencyKey({ day }: AvailabilityJobData): string {
    return day;
  }

  async handle({ day }: AvailabilityJobData): Promise<void> {
    const count = await this.score.refreshAll();
    this.logger.log({ message: 'availability refreshed', day, records: count });
  }
}
