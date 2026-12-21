import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { StorageService } from '../../../core/storage/storage.service';
import { DocumentRepository } from '../../collection/repositories/document.repository';
import { sha256Of, storageKeyFor } from '../../collection/services/archive.service';

export interface SubmittedFile {
  source: { id: string; key: string };
  originUrl: string;
  body: Buffer;
  mimeType: string;
  extension: string;
  listedDate?: Date;
  extra?: Record<string, string>;
}

export interface StoredDocument {
  id: string;
  storageKey: string;
}

/**
 * Archives what an editor submitted. Unlike the fetch job's `ArchiveService` it announces nothing:
 * the caller decides which document gets an intake item.
 */
@Injectable()
export class DocumentStoreService {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly storage: StorageService,
  ) {}

  /** The same bytes from the same address are one document; a repeat returns the stored one. */
  async store(file: SubmittedFile, now: Date): Promise<StoredDocument> {
    const sha256 = sha256Of(file.body);
    const storageKey = storageKeyFor(file.source.key, now, sha256, file.extension);
    // The key is made of the hash, so writing the same bytes twice is harmless.
    await this.storage.put(storageKey, file.body, file.mimeType);
    const id = randomUUID();
    const created = await this.documents.createIfNew({
      id,
      sourceId: file.source.id,
      originUrl: file.originUrl,
      fetchedAt: now,
      sha256,
      mimeType: file.mimeType,
      storageKey,
      sizeBytes: file.body.length,
      titleRaw: null,
      listedDate: file.listedDate ?? null,
      listingExtra: file.extra && Object.keys(file.extra).length > 0 ? file.extra : null,
    });
    if (created) return { id, storageKey };
    const existing = await this.documents.findByOriginAndSha(file.originUrl, sha256);
    if (!existing) throw new Error('Document was not stored');
    return { id: existing.id, storageKey: existing.storageKey };
  }
}
