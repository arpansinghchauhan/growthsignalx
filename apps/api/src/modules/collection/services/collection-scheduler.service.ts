import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { QueueService } from '../../../core/queue/queue.service';
import { FetchJobProducer, fetchSlot } from '../jobs/fetch.job';
import { SourceRepository } from '../repositories/source.repository';
import { CronSchedule, cronMatches, parseCron } from './cron';

const MINUTE_MS = 60_000;
const TICK_MS = 15_000;
/** After a pause (a slow database, a restart) at most this many missed minutes are made up. */
const MAX_CATCH_UP_MINUTES = 10;

/**
 * Enqueues `collection.fetch` for every active source when its cron (IST, from `sources.yaml`)
 * fires (Feature003 §4-§5). Runs in the scheduler process only. The job's idempotency key is
 * `sourceKey + date + hour`, so a restart or a second scheduler cannot make a second run.
 */
@Injectable()
export class CollectionSchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CollectionSchedulerService.name);
  private timer: NodeJS.Timeout | undefined;
  private lastMinute: number | undefined;
  private ticking = false;
  private readonly parsed = new Map<string, CronSchedule | null>();

  constructor(
    private readonly sources: SourceRepository,
    private readonly queue: QueueService,
    private readonly producer: FetchJobProducer,
  ) {}

  onApplicationBootstrap(): void {
    // The first tick runs on the next interval, after the source sync of this process has finished.
    this.timer = setInterval(() => void this.tick(new Date()), TICK_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Makes up every minute since the last tick, then enqueues the sources that are due. Returns how many. */
  async tick(now: Date): Promise<number> {
    if (this.ticking) return 0;
    this.ticking = true;
    try {
      const current = Math.floor(now.getTime() / MINUTE_MS);
      const first = Math.max(
        (this.lastMinute ?? current - 1) + 1,
        current - MAX_CATCH_UP_MINUTES + 1,
      );
      this.lastMinute = current;
      if (first > current) return 0;

      const sources = await this.sources.findSchedulable();
      let enqueued = 0;
      for (const source of sources) {
        const schedule = this.scheduleOf(source.key, source.schedule);
        if (!schedule) continue;
        let due = false;
        for (let minute = first; minute <= current && !due; minute++) {
          due = cronMatches(schedule, new Date(minute * MINUTE_MS));
        }
        if (!due) continue;
        try {
          const id = await this.queue.enqueue(this.producer, {
            sourceKey: source.key,
            slot: fetchSlot(now),
            trigger: 'scheduled',
          });
          if (id) enqueued++;
        } catch (error) {
          this.logger.error({
            message: 'could not enqueue fetch',
            sourceKey: source.key,
            error: (error as Error).message,
          });
        }
      }
      return enqueued;
    } catch (error) {
      this.logger.error({ message: 'scheduler tick failed', error: (error as Error).message });
      return 0;
    } finally {
      this.ticking = false;
    }
  }

  private scheduleOf(key: string, expression: string | null): CronSchedule | null {
    const cacheKey = `${key}|${expression}`;
    if (!this.parsed.has(cacheKey)) {
      try {
        this.parsed.set(cacheKey, parseCron(expression ?? ''));
      } catch (error) {
        this.logger.error({
          message: 'bad source schedule',
          sourceKey: key,
          error: (error as Error).message,
        });
        this.parsed.set(cacheKey, null);
      }
    }
    return this.parsed.get(cacheKey) ?? null;
  }
}
