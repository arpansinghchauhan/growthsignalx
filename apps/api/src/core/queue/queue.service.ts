import { Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { RequestContextService } from '../context/request-context.service';
import type { BaseJob, RetryPolicy } from './base-job';

export interface QueueRetryOptions {
  retryLimit: number;
  retryDelay: number;
  retryBackoff: boolean;
  expireInSeconds?: number;
}

/** A job as pg-boss hands it to a worker. */
export interface RawJob {
  id: string;
  data: unknown;
  retryCount: number;
  retryLimit: number;
}

/** The part of pg-boss this module uses. */
export interface QueueClient {
  start(): Promise<unknown>;
  stop(): Promise<void>;
  getQueues(): Promise<unknown[]>;
  on(event: 'error', listener: (error: Error) => void): unknown;
  createQueue(name: string, options: QueueRetryOptions & { policy: 'exclusive' }): Promise<void>;
  updateQueue(name: string, options: QueueRetryOptions): Promise<void>;
  send(name: string, data: object, options: { singletonKey: string }): Promise<string | null>;
  work(
    name: string,
    options: { includeMetadata: true },
    handler: (jobs: RawJob[]) => Promise<void>,
  ): Promise<string>;
}

function retryOptions(retry: RetryPolicy): QueueRetryOptions {
  return {
    retryLimit: retry.retryLimit,
    retryDelay: retry.retryDelaySeconds,
    retryBackoff: retry.retryBackoff,
    ...(retry.expireInSeconds !== undefined && { expireInSeconds: retry.expireInSeconds }),
  };
}

/** pg-boss's own limit for one attempt when a job does not set one. */
export const DEFAULT_EXPIRE_SECONDS = 900;

export interface QueueOptions {
  /** Connect on first use, so that a queue failure does not stop the process from booting. */
  lazy?: boolean;
}

export class QueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
  private readonly context = new RequestContextService();
  private readonly queues = new Map<string, Promise<void>>();
  private connecting: Promise<QueueClient> | undefined;

  constructor(
    private readonly createClient: () => Promise<QueueClient>,
    private readonly options: QueueOptions = {},
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.options.lazy) await this.connect();
  }

  /** True when the queue answers. */
  async ping(): Promise<boolean> {
    try {
      const client = await this.connect();
      await client.getQueues();
      return true;
    } catch (error) {
      this.logger.error(`Queue check failed: ${(error as Error).message}`);
      return false;
    }
  }

  /** Returns the job id, or null when the same work is already waiting or running. */
  async enqueue<T extends object>(job: BaseJob<T>, data: T): Promise<string | null> {
    const singletonKey = job.idempotencyKey(data);
    if (!singletonKey) throw new Error(`Job ${job.name} gave an empty idempotency key`);
    const client = await this.prepare(job);
    return client.send(job.name, data, { singletonKey });
  }

  /** Runs the queued jobs of this kind, one at a time. Call it in the worker process only. */
  async consume<T extends object>(job: BaseJob<T>): Promise<void> {
    // Only the HTTP process has a lazy queue.
    if (this.options.lazy) throw new Error(`Job ${job.name} must not run in the HTTP process`);
    const client = await this.prepare(job);
    await client.work(job.name, { includeMetadata: true }, async ([received]) => {
      if (received) await this.execute(job, received);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    const client = await this.connecting?.catch(() => undefined);
    await client?.stop();
    this.connecting = undefined;
    this.queues.clear();
  }

  /** Creates the job's queue on first use, or brings its retry policy up to date. */
  private async prepare<T extends object>(job: BaseJob<T>): Promise<QueueClient> {
    const client = await this.connect();
    let ready = this.queues.get(job.name);
    if (!ready) {
      const options = retryOptions(job.retry);
      ready = client
        .createQueue(job.name, { policy: 'exclusive', ...options })
        .then(() => client.updateQueue(job.name, options))
        .catch((error: unknown) => {
          this.queues.delete(job.name);
          throw error;
        });
      this.queues.set(job.name, ready);
    }
    await ready;
    return client;
  }

  /** One attempt, logged under the job's own ids. A failure is rethrown so pg-boss can retry. */
  private execute<T extends object>(job: BaseJob<T>, received: RawJob): Promise<void> {
    const { id: jobId, retryCount, retryLimit } = received;
    const details = { jobId, attempt: retryCount + 1 };
    return this.context.run({ jobName: job.name, requestId: jobId }, async () => {
      const started = Date.now();
      this.logger.log({ message: 'job started', ...details });
      // The signal fires when pg-boss gives up on this attempt, so a retry cannot overlap it.
      const limit = job.retry.expireInSeconds ?? DEFAULT_EXPIRE_SECONDS;
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new Error(`job attempt exceeded ${limit} seconds`)),
        limit * 1000,
      );
      try {
        await job.handle(received.data as T, controller.signal);
      } catch (error) {
        const { message, stack } = error instanceof Error ? error : new Error(String(error));
        this.logger.error(
          {
            message: 'job failed',
            ...details,
            error: message,
            willRetry: retryCount < retryLimit,
            durationMs: Date.now() - started,
          },
          stack,
        );
        throw error;
      } finally {
        clearTimeout(timer);
      }
      this.logger.log({ message: 'job completed', ...details, durationMs: Date.now() - started });
    });
  }

  private connect(): Promise<QueueClient> {
    this.connecting ??= this.start().catch((error: unknown) => {
      this.connecting = undefined;
      throw error;
    });
    return this.connecting;
  }

  private async start(): Promise<QueueClient> {
    const client = await this.createClient();
    client.on('error', (error) => this.logger.error(`Queue error: ${error.message}`));
    try {
      await client.start();
    } catch (error) {
      await client.stop().catch(() => undefined);
      throw error;
    }
    return client;
  }
}
