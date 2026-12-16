import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { QueueService } from '../../../core/queue/queue.service';
import type { RecordDraftedEvent } from '../events/processing-events';
import { PiiJob } from '../jobs/pii.job';

/** A drafted record goes on to the personal-data check before any later step. */
@Injectable()
export class RecordDraftedListener {
  private readonly logger = new Logger(RecordDraftedListener.name);

  constructor(
    private readonly queue: QueueService,
    private readonly piiJob: PiiJob,
  ) {}

  @OnEvent('processing.record.drafted')
  async onDrafted(event: RecordDraftedEvent): Promise<void> {
    try {
      await this.queue.enqueue(this.piiJob, { intakeItemId: event.intakeItemId });
    } catch (error) {
      // The record stays a draft with hasPersonalDataRisk unset; Feature005's publish gate
      // requires the pii step to have run, and the retry endpoint starts it again.
      this.logger.error({
        message: 'could not queue pii',
        intakeItemId: event.intakeItemId,
        error: (error as Error).message,
      });
    }
  }
}
