import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { QueueService } from '../../../core/queue/queue.service';
import { SourceRepository } from '../../collection/repositories/source.repository';
import { RenderJob } from '../jobs/render.job';
import { IntakeItemRepository } from '../repositories/intake-item.repository';

/** Opens intake items and starts their pipeline. */
@Injectable()
export class IntakeService {
  private readonly logger = new Logger(IntakeService.name);

  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly sources: SourceRepository,
    private readonly queue: QueueService,
    private readonly render: RenderJob,
  ) {}

  /**
   * Called for every newly archived document (`collection.document.archived`). Idempotent: the
   * item is unique per document and the render job per item, so a repeat does nothing new.
   */
  async openForDocument(documentId: string, sourceId: string): Promise<string> {
    const source = await this.sources.findById(sourceId);
    const route = source?.method === 'rss' ? 'feed' : 'scraper';
    const created = await this.intake.createForDocumentIfNew({
      id: randomUUID(),
      route,
      sourceId,
      documentId,
    });
    const item = await this.intake.findByDocumentId(documentId);
    if (!item) throw new Error(`Intake item for document ${documentId} was not stored`);
    if (!created) this.logger.debug({ message: 'intake item already open', documentId });
    await this.queue.enqueue(this.render, { intakeItemId: item.id });
    return item.id;
  }
}
