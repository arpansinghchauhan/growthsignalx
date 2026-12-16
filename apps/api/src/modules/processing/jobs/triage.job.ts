import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { TriageService } from '../services/triage.service';

export interface TriageJobData {
  intakeItemId: string;
}

/** `processing.triage` (Feature004 §4): idempotent by (intake item, step). */
@Injectable()
export class TriageJob extends BaseJob<TriageJobData> {
  readonly name = 'processing.triage';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly triage: TriageService) {
    super();
  }

  idempotencyKey({ intakeItemId }: TriageJobData): string {
    return `${intakeItemId}:triage`;
  }

  async handle({ intakeItemId }: TriageJobData): Promise<void> {
    await this.triage.run(intakeItemId);
  }
}
