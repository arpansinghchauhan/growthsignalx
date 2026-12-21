import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { QueueService } from '../../../core/queue/queue.service';
import { RenderJob } from '../jobs/render.job';
import { IntakeItemRepository } from '../repositories/intake-item.repository';

const SWEEP_EVERY_MS = 10 * 60_000;
/** An item younger than this is probably still on its way to the queue. */
export const STALE_AFTER_MS = 15 * 60_000;
const BATCH = 100;

/**
 * Re-enqueues intake items left in `new`: the archive event was lost, or the process stopped
 * between creating the item and enqueueing its render job. Safe to repeat: the render job is
 * idempotent by (item, step) and the render service ignores an item that is no longer `new`.
 */
@Injectable()
export class IntakeSweeperService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(IntakeSweeperService.name);
  private timer: NodeJS.Timeout | undefined;
  private sweeping = false;

  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly queue: QueueService,
    private readonly render: RenderJob,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.sweep(new Date()), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Returns how many items were queued again. Never throws: the next pass tries again. */
  async sweep(now: Date): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      const stale = await this.intake.findStaleNew(new Date(now.getTime() - STALE_AFTER_MS), BATCH);
      for (const item of stale) {
        await this.queue.enqueue(this.render, { intakeItemId: item.id });
      }
      if (stale.length > 0) {
        this.logger.warn({ message: 'stale intake items queued again', count: stale.length });
      }
      return stale.length;
    } catch (error) {
      this.logger.error({ message: 'intake sweep failed', error: (error as Error).message });
      return 0;
    } finally {
      this.sweeping = false;
    }
  }
}
