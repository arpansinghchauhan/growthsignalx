import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { QueueService } from '../../../core/queue/queue.service';
import type { RecordScoredEvent } from '../events/processing-events';
import { EditionizeJob } from '../jobs/editionize.job';

/** A scored record (checked, deduplicated) goes on to the per-edition copy step. */
@Injectable()
export class RecordScoredListener {
  private readonly logger = new Logger(RecordScoredListener.name);

  constructor(
    private readonly queue: QueueService,
    private readonly editionizeJob: EditionizeJob,
  ) {}

  @OnEvent('processing.record.scored')
  async onScored(event: RecordScoredEvent): Promise<void> {
    try {
      await this.queue.enqueue(this.editionizeJob, { recordId: event.recordId });
    } catch (error) {
      // The record keeps its draft state; an editor can write the copies by hand.
      this.logger.error({
        message: 'could not queue editionize',
        recordId: event.recordId,
        error: (error as Error).message,
      });
    }
  }
}
