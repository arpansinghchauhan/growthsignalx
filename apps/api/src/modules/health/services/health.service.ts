import { Injectable, Logger } from '@nestjs/common';
import { QueueService } from '../../../core/queue/queue.service';
import { CheckStatus, HealthDto } from '../dto/health.dto';
import { HealthRepository } from '../repositories/health.repository';

const TIMEOUT_MS = 5000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly repository: HealthRepository,
    private readonly queueService: QueueService,
  ) {}

  async check(): Promise<HealthDto> {
    const [db, queue] = await Promise.all([
      this.probe('db', () => this.repository.ping()),
      this.probe('queue', () => this.queueService.ping()),
    ]);
    return { status: db === 'ok' && queue === 'ok' ? 'ok' : 'degraded', db, queue };
  }

  /** A check that fails or does not answer in time is an error, never a hanging request. */
  private async probe(name: string, check: () => Promise<boolean>): Promise<CheckStatus> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), TIMEOUT_MS);
    });
    try {
      return (await Promise.race([check(), timeout])) ? 'ok' : 'error';
    } catch (error) {
      this.logger.warn(`Health check "${name}" failed: ${(error as Error).message}`);
      return 'error';
    } finally {
      clearTimeout(timer);
    }
  }
}
