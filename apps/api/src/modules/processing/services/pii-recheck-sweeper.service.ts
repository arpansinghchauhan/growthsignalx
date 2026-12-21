import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { QueueService } from '../../../core/queue/queue.service';
import { PiiJob } from '../jobs/pii.job';
import { RecordPipelineRepository } from '../repositories/record-pipeline.repository';

const SWEEP_EVERY_MS = 10 * 60_000;
/** A record changed more recently than this is probably still on its way to the queue. */
export const PII_STALE_AFTER_MS = 15 * 60_000;
const BATCH = 100;

/**
 * Recovers records stuck without a current personal-data certificate: a merge that committed but whose re-check could
 * not be queued (the duplicate is gone, so the dedupe job cannot repeat it), a lost event, or a check that gave up.
 * The check is queued for the record's CURRENT version, so it is never suppressed by older work. Bounded and fair: the outcome
 * markers on the intake items (`pii_incomplete|pii_failed:<reason>#<attempts>@v<version>`) count only at the record's
 * current version, a record is terminal at `PII_MAX_ATTEMPTS`, one attempted within the grace period is left alone, and the
 * oldest attempt goes first. History at an earlier version never blocks. Safe to repeat: the job is idempotent per (item,
 * version), obsolete or already-certified work is a no-op in the service, and the record's compare-and-set refuses a stale write.
 */
@Injectable()
export class PiiRecheckSweeperService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PiiRecheckSweeperService.name);
  private timer: NodeJS.Timeout | undefined;
  private sweeping = false;

  constructor(
    private readonly records: RecordPipelineRepository,
    private readonly queue: QueueService,
    private readonly piiJob: PiiJob,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.sweep(new Date()), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Returns how many checks were queued. Never throws: the next pass tries again. */
  async sweep(now: Date): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    let queued = 0;
    try {
      const stuck = await this.records.findUncertified(
        new Date(now.getTime() - PII_STALE_AFTER_MS),
        BATCH,
      );
      for (const row of stuck) {
        try {
          const id = await this.queue.enqueue(this.piiJob, {
            intakeItemId: row.intakeItemId,
            recordId: row.recordId,
            recordVersion: row.version,
          });
          if (id !== null) queued += 1;
        } catch (error) {
          this.logger.error({
            message: 'could not queue a personal-data re-check',
            recordId: row.recordId,
            error: (error as Error).message,
          });
        }
      }
      if (queued > 0) {
        this.logger.warn({
          message: 'uncertified records queued for a personal-data check',
          count: queued,
        });
      }
      return queued;
    } catch (error) {
      this.logger.error({ message: 'personal-data sweep failed', error: (error as Error).message });
      return queued;
    } finally {
      this.sweeping = false;
    }
  }
}
