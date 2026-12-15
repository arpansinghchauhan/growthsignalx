import { Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

/** The part of pg-boss this module uses. */
export interface QueueClient {
  start(): Promise<unknown>;
  stop(): Promise<void>;
  getQueues(): Promise<unknown[]>;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface QueueOptions {
  /** Connect on first use, so that a queue failure does not stop the process from booting. */
  lazy?: boolean;
}

export class QueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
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

  async onApplicationShutdown(): Promise<void> {
    const client = await this.connecting?.catch(() => undefined);
    await client?.stop();
    this.connecting = undefined;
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
