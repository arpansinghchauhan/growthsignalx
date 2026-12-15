import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { DocumentArchivedEvent } from '../../collection/events/collection-events';
import { IntakeService } from '../services/intake.service';

/** Every newly archived document becomes an intake item and starts the pipeline. */
@Injectable()
export class DocumentArchivedListener {
  private readonly logger = new Logger(DocumentArchivedListener.name);

  constructor(private readonly intake: IntakeService) {}

  @OnEvent('collection.document.archived')
  async onArchived(event: DocumentArchivedEvent): Promise<void> {
    try {
      await this.intake.openForDocument(event.documentId, event.sourceId);
    } catch (error) {
      // An event handler must not break the fetch run that emitted it.
      this.logger.error({
        message: 'could not open intake item',
        documentId: event.documentId,
        error: (error as Error).message,
      });
    }
  }
}
