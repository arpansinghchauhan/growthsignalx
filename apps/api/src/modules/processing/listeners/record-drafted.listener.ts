import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { QueueService } from '../../../core/queue/queue.service';
import type { RecordDraftedEvent } from '../events/processing-events';
import { DedupeJob } from '../jobs/dedupe.job';

/** A drafted record goes on to dedupe, which queues scoring. */
@Injectable()
export class RecordDraftedListener {
  private readonly logger = new Logger(RecordDraftedListener.name);

  constructor(
    private readonly queue: QueueService,
    private readonly dedupeJob: DedupeJob,
  ) {}

  @OnEvent('processing.record.drafted')
  async onDrafted(event: RecordDraftedEvent): Promise<void> {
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
