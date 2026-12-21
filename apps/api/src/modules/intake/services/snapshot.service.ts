import { Injectable, Logger } from '@nestjs/common';
import { QueueService } from '../../../core/queue/queue.service';
import { DocumentRepository } from '../../collection/repositories/document.repository';
import { SourceRepository } from '../../collection/repositories/source.repository';
import { FetchError } from '../../collection/http/fetch-error';
import { PoliteHttpClient } from '../../collection/http/polite-http-client';
import { IntakeItemRepository } from '../../processing/repositories/intake-item.repository';
import { RenderJobProducer } from '../../processing/jobs/render.definition';
import { DocumentStoreService } from './document-store.service';

const EXTENSIONS: Record<string, string> = {
  'text/html': 'html',
  'application/xhtml+xml': 'html',
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/**
 * Fetches the page of a pasted link with the polite client (gap, robots.txt, no captcha or login,
 * TLS verified). An item that has a screenshot keeps it as its evidence and the page is only kept
 * beside it; an item without one gets the page as its document and enters the pipeline.
 */
@Injectable()
export class SnapshotService {
  private readonly logger = new Logger(SnapshotService.name);

  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly sources: SourceRepository,
    private readonly documents: DocumentRepository,
    private readonly store: DocumentStoreService,
    private readonly http: PoliteHttpClient,
    private readonly queue: QueueService,
    private readonly render: RenderJobProducer,
  ) {}

  async run(intakeItemId: string, url: string): Promise<void> {
    const item = await this.intake.findById(intakeItemId);
    const source = item?.sourceId ? await this.sources.findById(item.sourceId) : null;
    if (!item || !source) {
      this.logger.warn({ message: 'snapshot skipped: no intake item or source', intakeItemId });
      return;
    }
    // A retry after the document was attached only has to queue the render again.
    const needsDocument = !item.documentId;
    if (!needsDocument && !item.screenshotKey) {
      await this.queue.enqueue(this.render, { intakeItemId });
      return;
    }

    let response;
    try {
      response = await this.http.get(url);
    } catch (error) {
      if (!(error instanceof FetchError)) throw error;
      this.logger.warn({ message: 'snapshot not fetched', intakeItemId, kind: error.kind });
      if (needsDocument) {
        await this.intake.update(intakeItemId, {
          status: 'failed',
          error: `snapshot_unfetchable:${error.kind}`,
        });
      }
      return;
    }

    const mimeType =
      response.contentType.split(';')[0]!.trim().toLowerCase() || 'application/octet-stream';
    const stored = await this.store.store(
      {
        source,
        // A copy beside a screenshot must not stop the collector from processing the link itself.
        originUrl: needsDocument ? url : `${url}#gsx-snapshot`,
        body: response.body,
        mimeType,
        extension: EXTENSIONS[mimeType] ?? 'bin',
      },
      new Date(),
    );
    if (!needsDocument) {
      // Nothing reads this copy through the pipeline, so no check ever looks for private people in it.
      await this.documents.markContainsPersonalData(stored.id);
      return;
    }
    const taken = await this.intake.findByDocumentId(stored.id);
    if (taken && taken.id !== intakeItemId) {
      await this.intake.update(intakeItemId, { status: 'triaged_out', triageReason: 'duplicate' });
      return;
    }
    await this.intake.update(intakeItemId, { documentId: stored.id });
    await this.queue.enqueue(this.render, { intakeItemId });
  }
}
