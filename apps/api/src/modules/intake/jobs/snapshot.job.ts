import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { SnapshotService } from '../services/snapshot.service';

export interface SnapshotJobData {
  intakeItemId: string;
  url: string;
}

/** Name, retry policy and idempotency key of `intake.snapshot`, shared by the api and the worker. */
export abstract class SnapshotJobDefinition extends BaseJob<SnapshotJobData> {
  readonly name = 'intake.snapshot';
  // Fetch problems are recorded on the item, not thrown, so a retry only follows our own failures.
  readonly retry: RetryPolicy = { retryLimit: 2, retryDelaySeconds: 60, retryBackoff: true };

  idempotencyKey({ intakeItemId }: SnapshotJobData): string {
    return `${intakeItemId}:snapshot`;
  }
}

/** The sending side, for the API, which has no fetching stack. */
@Injectable()
export class SnapshotJobProducer extends SnapshotJobDefinition {
  handle(): Promise<void> {
    return Promise.reject(new Error('intake.snapshot runs in the worker only'));
  }
}

/** `intake.snapshot` (Feature005 §4): archive the pasted page. Runs in the worker. */
@Injectable()
export class SnapshotJob extends SnapshotJobDefinition {
  constructor(private readonly snapshots: SnapshotService) {
    super();
  }

  async handle({ intakeItemId, url }: SnapshotJobData): Promise<void> {
    await this.snapshots.run(intakeItemId, url);
  }
}
