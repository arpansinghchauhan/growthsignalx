import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { MonitoringService } from '../services/monitoring.service';
import { NotificationService } from '../services/notification.service';

export interface CheckJobData {
  /** The interval the check belongs to, so two schedulers enqueue it once. */
  slot: string;
}

export interface SummaryJobData {
  /** IST date of the summary. */
  date: string;
}

export abstract class CheckJobDefinition extends BaseJob<CheckJobData> {
  readonly name = 'monitoring.check';
  // The next interval runs anyway, so one retry is enough.
  readonly retry: RetryPolicy = { retryLimit: 1, retryDelaySeconds: 60, retryBackoff: false };

  idempotencyKey({ slot }: CheckJobData): string {
    return slot;
  }
}

export abstract class SummaryJobDefinition extends BaseJob<SummaryJobData> {
  readonly name = 'monitoring.summary';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 300, retryBackoff: true };

  idempotencyKey({ date }: SummaryJobData): string {
    return date;
  }
}

/** `monitoring.check` (Feature007 §4). Runs in the worker. */
@Injectable()
export class CheckJob extends CheckJobDefinition {
  constructor(private readonly monitoring: MonitoringService) {
    super();
  }

  async handle(): Promise<void> {
    await this.monitoring.runChecks();
  }
}

/** The daily list of open alerts (Feature007 §5). Runs in the worker. */
@Injectable()
export class SummaryJob extends SummaryJobDefinition {
  constructor(private readonly notifications: NotificationService) {
    super();
  }

  async handle(): Promise<void> {
    await this.notifications.dailySummary(new Date());
  }
}

/** The sending sides, for the scheduler, which has no monitoring stack. */
@Injectable()
export class CheckJobProducer extends CheckJobDefinition {
  handle(): Promise<void> {
    return Promise.reject(new Error('monitoring.check runs in the worker only'));
  }
}

@Injectable()
export class SummaryJobProducer extends SummaryJobDefinition {
  handle(): Promise<void> {
    return Promise.reject(new Error('monitoring.summary runs in the worker only'));
  }
}
