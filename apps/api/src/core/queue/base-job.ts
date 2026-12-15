export interface RetryPolicy {
  /** How many times a failed job runs again. */
  retryLimit: number;
  retryDelaySeconds: number;
  /** Doubles the delay after each failure. */
  retryBackoff: boolean;
}

/**
 * A background job (ENGINEERING_STANDARDS §7). `QueueService.enqueue` sends one and
 * `QueueService.consume`, in the worker only, runs them (ADR-0006).
 */
export abstract class BaseJob<T extends object> {
  /** The queue name. */
  abstract readonly name: string;
  abstract readonly retry: RetryPolicy;

  /**
   * Names the work the data asks for. While a job with this key waits, runs or waits for a retry,
   * another one is not added.
   */
  abstract idempotencyKey(data: T): string;

  /**
   * Must be safe to run again for the same key: a finished job can be enqueued again, and a failed
   * one is retried from the start. The data is stored in the database: send ids, not documents.
   * pg-boss fails an attempt after 15 minutes, and a retry may then overlap the slow one.
   */
  abstract handle(data: T): Promise<void>;
}
