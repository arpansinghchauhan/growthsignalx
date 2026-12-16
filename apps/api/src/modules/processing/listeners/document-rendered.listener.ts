import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { QueueService } from '../../../core/queue/queue.service';
import type { DocumentRenderedEvent } from '../events/processing-events';
import { TriageJob } from '../jobs/triage.job';

/** A rendered document goes on to triage. */
@Injectable()
export class DocumentRenderedListener {
  private readonly logger = new Logger(DocumentRenderedListener.name);

  constructor(
    private readonly queue: QueueService,
    private readonly triageJob: TriageJob,
  ) {}

  @OnEvent('processing.document.rendered')
  async onRendered(event: DocumentRenderedEvent): Promise<void> {
    try {
      await this.queue.enqueue(this.triageJob, { intakeItemId: event.intakeItemId });
    } catch (error) {
      // The render job already succeeded; a lost enqueue is logged, and a retry of the render
      // job (which emits again) or the retry endpoint starts triage again.
      this.logger.error({
        message: 'could not queue triage',
        intakeItemId: event.intakeItemId,
        error: (error as Error).message,
      });
    }
  }
}
