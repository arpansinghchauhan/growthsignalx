import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CITY_ACCESS, CityAccess } from '../../../core/auth/city-scope';
import { AppException } from '../../../core/exceptions/app.exception';
import { StorageService } from '../../../core/storage/storage.service';
import { DocumentDto } from '../dto/source-admin.dto';
import { DocumentRepository } from '../repositories/document.repository';
import { SourceRepository } from '../repositories/source.repository';

/** How long the link to an original stays valid. */
export const DOCUMENT_URL_SECONDS = 300;

@Injectable()
export class DocumentsAdminService {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly sources: SourceRepository,
    private readonly storage: StorageService,
    @Inject(CITY_ACCESS) private readonly access: CityAccess,
  ) {}

  async get(user: AuthUser, id: string): Promise<DocumentDto> {
    const document = await this.documents.findById(id);
    const source = document ? await this.sources.findById(document.sourceId) : null;
    if (!document || !source) {
      throw new AppException('DOCUMENT_NOT_FOUND', 'Document not found', 404, { id });
    }
    await this.access.assertAllowed(user, source.cityId);
    return {
      id: document.id,
      sourceKey: source.key,
      originUrl: document.originUrl,
      fetchedAt: document.fetchedAt.toISOString(),
      sha256: document.sha256,
      mimeType: document.mimeType,
      sizeBytes: document.sizeBytes,
      titleRaw: document.titleRaw,
      listedDate: document.listedDate?.toISOString().slice(0, 10) ?? null,
      pageCount: document.pageCount,
      containsPersonalData: document.containsPersonalData,
      url: await this.storage.signedUrl(document.storageKey, DOCUMENT_URL_SECONDS),
      urlExpiresInSeconds: DOCUMENT_URL_SECONDS,
    };
  }
}
