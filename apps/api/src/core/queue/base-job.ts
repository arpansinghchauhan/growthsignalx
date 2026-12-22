export interface RetryPolicy {
  /** How many times a failed job runs again. */
  retryLimit: number;
  retryDelaySeconds: number;
  /** Doubles the delay after each failure. */
  retryBackoff: boolean;
  /**
   * How long one attempt may run before pg-boss fails it (default 900, 15 minutes). The attempt's
   * `AbortSignal` fires at the same moment, so a handler that listens stops before the retry starts.
   */
  expireInSeconds?: number;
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
   * pg-boss fails an attempt after `retry.expireInSeconds` (15 minutes unless set) and may then
   * start a retry: a handler that can run that long must pass `signal` to what it waits on (fetch,
   * timers, loops) and stop when it aborts, or the retry overlaps the slow attempt.
   */
  abstract handle(data: T, signal: AbortSignal): Promise<void>;
}
