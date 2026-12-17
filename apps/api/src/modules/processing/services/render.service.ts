import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppConfig } from '../../../core/config/app-config';
import { APP_CONFIG } from '../../../core/config/config.module';
import type { Document } from '../../../core/database/generated/client';
import { StorageService } from '../../../core/storage/storage.service';
import { DocumentRepository } from '../../collection/repositories/document.repository';
import { DocumentRenderedEvent } from '../events/processing-events';
import { HTML_RENDERER, type HtmlRenderer } from '../render/html-renderer';
import { PDF_RENDERER, RenderError, type PdfRenderer } from '../render/pdf-renderer';
import { IntakeItemRepository } from '../repositories/intake-item.repository';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const OCTET_TYPES = new Set(['application/octet-stream', 'binary/octet-stream']);
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

/** `pages/<documentId>/001.png`: page numbers are 1-based, as a reader counts them. */
export function pageImageKey(documentId: string, pageNumber: number): string {
  return `pages/${documentId}/${String(pageNumber).padStart(3, '0')}.png`;
}

/** Government servers often send PDFs as octet-stream: trust the `%PDF-` magic bytes or a .pdf address. */
function looksLikePdf(bytes: Buffer, document: Document): boolean {
  if (bytes.subarray(0, 1024).includes('%PDF-')) return true;
  try {
    return new URL(document.originUrl).pathname.toLowerCase().endsWith('.pdf');
  } catch {
    return false;
  }
}

interface Pages {
  pageCount: number;
  keys: string[];
  rawText?: string;
  screenshotKey?: string;
}

/**
 * `processing.render` (Feature004 §4 step 1, ADR-0005): PDF → page images, images pass through,
 * HTML → screenshot plus main text. A PDF is never read as text.
 */
@Injectable()
export class RenderService {
  private readonly logger = new Logger(RenderService.name);

  constructor(
    private readonly intake: IntakeItemRepository,
    private readonly documents: DocumentRepository,
    private readonly storage: StorageService,
    @Inject(PDF_RENDERER) private readonly pdf: PdfRenderer,
    @Inject(HTML_RENDERER) private readonly html: HtmlRenderer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Safe to run again. A file that cannot be rendered fails the item (a retry would change
   * nothing); a storage or database error is thrown so the job is retried.
   */
  async run(intakeItemId: string): Promise<void> {
    const item = await this.intake.findById(intakeItemId);
    if (!item?.documentId) {
      this.logger.warn({ message: 'render skipped: no intake item or document', intakeItemId });
      return;
    }
    if (item.status !== 'new' && item.status !== 'in_processing') return;
    const document = await this.documents.findById(item.documentId);
    if (!document) {
      await this.intake.update(item.id, { status: 'failed', error: 'document_missing' });
      return;
    }
    if (item.status === 'new') await this.intake.update(item.id, { status: 'in_processing' });

    try {
      const rendered = await this.renderDocument(
        document,
        item.rawText !== null && item.rawText !== '',
      );
      if (rendered.keys.length > 0 || document.pageImageKeys.length === 0) {
        await this.documents.setPages(document.id, rendered.pageCount, rendered.keys);
      }
      if (rendered.rawText !== undefined) {
        await this.intake.update(item.id, {
          rawText: rendered.rawText,
          screenshotKey: rendered.screenshotKey ?? null,
        });
      }
    } catch (error) {
      if (!(error instanceof RenderError)) throw error;
      this.logger.warn({ message: 'render failed', intakeItemId, reason: error.message });
      await this.intake.update(item.id, { status: 'failed', error: error.message.slice(0, 500) });
      return;
    }
    const event = new DocumentRenderedEvent(item.id, document.id);
    this.events.emit(event.name, event);
  }

  private async renderDocument(document: Document, textStored: boolean): Promise<Pages> {
    const mime = document.mimeType;
    if (IMAGE_TYPES.has(mime)) {
      return { pageCount: 1, keys: [document.storageKey] };
    }
    const original = await this.storage.get(document.storageKey);
    if (mime === 'application/pdf' || (OCTET_TYPES.has(mime) && looksLikePdf(original, document))) {
      return this.renderPdf(document, original);
    }
    if (HTML_TYPES.has(mime)) return this.renderHtml(document, original, textStored);
    throw new RenderError(`Unsupported file type: ${mime}`);
  }

  private async renderPdf(document: Document, original: Buffer): Promise<Pages> {
    const { renderDpi, renderMaxPages } = this.config.processing;
    const { pageCount, pages } = await this.pdf.render(original, {
      dpi: renderDpi,
      maxPages: renderMaxPages,
    });
    if (pages.length === 0) throw new RenderError('PDF has no pages');
    const keys: string[] = [];
    for (const [index, png] of pages.entries()) {
      const key = pageImageKey(document.id, index + 1);
      await this.storage.put(key, png, 'image/png');
      keys.push(key);
    }
    return { pageCount, keys };
  }

  private async renderHtml(
    document: Document,
    original: Buffer,
    textStored: boolean,
  ): Promise<Pages> {
    const key = pageImageKey(document.id, 1);
    if (textStored && document.pageImageKeys.includes(key) && (await this.storage.exists(key))) {
      return { pageCount: 1, keys: [] };
    }
    const { screenshot, text } = await this.html.render(original, document.originUrl);
    await this.storage.put(key, screenshot, 'image/png');
    return { pageCount: 1, keys: [key], rawText: text, screenshotKey: key };
  }
}
