import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { QueueService } from '../../../core/queue/queue.service';
import type { PiiCheckedEvent, RecordDraftedEvent } from '../events/processing-events';
import { DedupeJob } from '../jobs/dedupe.job';
import { PiiJob } from '../jobs/pii.job';

/**
 * A drafted record goes to the personal-data check first. Only a COMPLETE check (the pii step
 * emits `processing.pii.checked` after certifying the record) moves it on to dedupe, which queues
 * scoring. A failed or incomplete check emits nothing, so nothing advances (Feature004 §4).
 */
@Injectable()
export class RecordDraftedListener {
  private readonly logger = new Logger(RecordDraftedListener.name);

  constructor(
    private readonly queue: QueueService,
    private readonly piiJob: PiiJob,
    private readonly dedupeJob: DedupeJob,
  ) {}

  @OnEvent('processing.record.drafted')
  async onDrafted(event: RecordDraftedEvent): Promise<void> {
    try {
      await this.queue.enqueue(this.piiJob, {
        intakeItemId: event.intakeItemId,
        recordId: event.recordId,
      });
    } catch (error) {
      // The record stays a draft with no certification; Feature005's publish gate requires the
      // pii step to have run, and the retry endpoint starts it again.
      this.logger.error({
        message: 'could not queue pii',
        intakeItemId: event.intakeItemId,
        error: (error as Error).message,
      });
    }
  }

  @OnEvent('processing.pii.checked')
  async onPiiChecked(event: PiiCheckedEvent): Promise<void> {
    try {
      await this.queue.enqueue(this.dedupeJob, { recordId: event.recordId });
    } catch (error) {
      this.logger.error({
        message: 'could not queue dedupe',
        recordId: event.recordId,
        error: (error as Error).message,
      });
    }
  }
}
