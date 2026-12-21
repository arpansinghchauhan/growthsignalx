import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { QueueService } from '../../../core/queue/queue.service';
import { istDate, istHour } from '../../../shared/utils/dates';
import { CheckJobProducer, SummaryJobProducer } from '../jobs/monitoring.jobs';
import { MONITORING_CONFIG, MonitoringConfig } from './monitoring-config';

const TICK_MS = 30_000;
export const CHECK_INTERVAL_MS = 15 * 60_000;
/** A scheduler that starts later than this after the summary hour sends no summary that day. */
const SUMMARY_WINDOW_HOURS = 3;

/** Enqueues the check every 15 minutes and the summary once a day. Scheduler process only. */
@Injectable()
export class MonitoringSchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MonitoringSchedulerService.name);
  private timer: NodeJS.Timeout | undefined;
  private lastSlot: string | undefined;
  private lastSummary: string | undefined;

  constructor(
    private readonly queue: QueueService,
    private readonly checks: CheckJobProducer,
    private readonly summaries: SummaryJobProducer,
    @Inject(MONITORING_CONFIG) private readonly config: MonitoringConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(new Date()), TICK_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(now: Date): Promise<void> {
    try {
      const slot = new Date(
        Math.floor(now.getTime() / CHECK_INTERVAL_MS) * CHECK_INTERVAL_MS,
      ).toISOString();
      if (slot !== this.lastSlot) {
        await this.queue.enqueue(this.checks, { slot });
        this.lastSlot = slot;
      }
      const date = istDate(now);
      const late = istHour(now) - this.config.summaryHourIst;
      if (date !== this.lastSummary && late >= 0 && late < SUMMARY_WINDOW_HOURS) {
        await this.queue.enqueue(this.summaries, { date });
        this.lastSummary = date;
      }
    } catch (error) {
      this.logger.error({ message: 'monitoring tick failed', error: (error as Error).message });
    }
  }
}
