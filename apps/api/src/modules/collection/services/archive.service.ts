import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { StorageService } from '../../../core/storage/storage.service';
import { istDate, parseIsoDate } from '../../../shared/utils/dates';
import type { FetchedDocument, ListedItem } from '../adapters/adapter';
import { DocumentArchivedEvent } from '../events/collection-events';
import { DocumentRepository } from '../repositories/document.repository';

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/html': 'html',
  'application/xhtml+xml': 'html',
  'application/rss+xml': 'xml',
  'application/atom+xml': 'xml',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/json': 'json',
  'text/plain': 'txt',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

export function sha256Of(body: Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

function extensionFor(mimeType: string, url: string): string {
  const known = EXTENSIONS[mimeType];
  if (known) return known;
  const fromUrl = /\.([a-z0-9]{1,5})$/i.exec(new URL(url).pathname)?.[1];
  return fromUrl ? fromUrl.toLowerCase() : 'bin';
}

/** `documents/<sourceKey>/<yyyy>/<mm>/<sha256>.<ext>`, the month in IST (Feature003 §5). */
export function storageKeyFor(
  sourceKey: string,
  fetchedAt: Date,
  sha256: string,
  ext: string,
): string {
  const [year, month] = istDate(fetchedAt).split('-');
  return `documents/${sourceKey}/${year}/${month}/${sha256}.${ext}`;
}

/** The archive step of the fetch job: keep the original bytes, record the Document. */
@Injectable()
export class ArchiveService {
  private readonly logger = new Logger(ArchiveService.name);

  constructor(
    private readonly documents: DocumentRepository,
    private readonly storage: StorageService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Stores the bytes, then the row, so a row never points at a missing file. Returns false when
   * this address already has a document with the same bytes: nothing is added and no event goes out.
   */
  async archive(
    source: { id: string; key: string },
    item: ListedItem,
    fetched: FetchedDocument,
    fetchedAt: Date,
  ): Promise<boolean> {
    const sha256 = sha256Of(fetched.body);
    const mimeType =
      fetched.mimeType.split(';')[0]!.trim().toLowerCase() || 'application/octet-stream';
    const storageKey = storageKeyFor(
      source.key,
      fetchedAt,
      sha256,
      extensionFor(mimeType, item.url),
    );
    // The key is made of the hash, so writing the same bytes twice is harmless.
    await this.storage.put(storageKey, fetched.body, mimeType);

    const id = randomUUID();
    const created = await this.documents.createIfNew({
      id,
      sourceId: source.id,
      originUrl: item.url,
      fetchedAt,
      sha256,
      mimeType,
      storageKey,
      sizeBytes: fetched.body.length,
      titleRaw: item.title || null,
      listedDate: this.listedDate(item),
      listingExtra: item.extra && Object.keys(item.extra).length > 0 ? item.extra : null,
    });
    if (created) {
      const event = new DocumentArchivedEvent(id, source.id);
      this.events.emit(event.name, event);
    }
    return created;
  }

  private listedDate(item: ListedItem): Date | null {
    if (!item.listedDate) return null;
    try {
      parseIsoDate(item.listedDate);
      return new Date(`${item.listedDate}T00:00:00Z`);
    } catch {
      this.logger.warn({ message: 'listed date ignored', url: item.url });
      return null;
    }
  }
}
