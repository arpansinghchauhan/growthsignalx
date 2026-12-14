import { Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

/** The part of pg-boss this module uses. */
export interface QueueClient {
  start(): Promise<unknown>;
  stop(): Promise<void>;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export class QueueService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
  private client: QueueClient | undefined;

  constructor(private readonly createClient: () => Promise<QueueClient>) {}

  async onModuleInit(): Promise<void> {
    const client = await this.createClient();
    client.on('error', (error) => this.logger.error(`Queue error: ${error.message}`));
    await client.start();
    this.client = client;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client?.stop();
    this.client = undefined;
  }
}
