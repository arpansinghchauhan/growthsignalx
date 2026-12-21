import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { CITY_ACCESS, CityAccess } from '../../../core/auth/city-scope';
import type { IntakeRoute, Source } from '../../../core/database/generated/client';
import { AppException } from '../../../core/exceptions/app.exception';
import { QueueService } from '../../../core/queue/queue.service';
import { istDate, parseIsoDate } from '../../../shared/utils/dates';
import { AuditService } from '../../audit/services/audit.service';
import { isCollectableLink } from '../../collection/adapters/html-utils';
import { SourceRepository } from '../../collection/repositories/source.repository';
import { sha256Of } from '../../collection/services/archive.service';
import { RenderJobProducer } from '../../processing/jobs/render.definition';
import { IntakeItemRepository } from '../../processing/repositories/intake-item.repository';
import {
  IntakeResultDto,
  LinkIntakeDto,
  UploadIntakeDto,
  UploadResultDto,
} from '../dto/intake.dto';
import { SnapshotJobProducer } from '../jobs/snapshot.job';
import { DocumentStoreService, StoredDocument } from './document-store.service';
import { detectFileType, FileType } from './file-type';

export interface UploadedBytes {
  buffer: Buffer;
}

const SOCIAL_CATEGORY = 'official_social';

const invalid = (message: string) =>
  new AppException('VALIDATION_FAILED', 'Validation failed', 400, { errors: [message] });

/** What an editor submits by hand (Feature005 §4). Each submission becomes an IntakeItem. */
@Injectable()
export class IntakeSubmissionService {
  constructor(
    private readonly sources: SourceRepository,
    private readonly intake: IntakeItemRepository,
    private readonly store: DocumentStoreService,
    private readonly queue: QueueService,
    private readonly render: RenderJobProducer,
    private readonly snapshot: SnapshotJobProducer,
    private readonly audit: AuditService,
    @Inject(CITY_ACCESS) private readonly access: CityAccess,
  ) {}

  async link(
    user: AuthUser,
    dto: LinkIntakeDto,
    screenshot: UploadedBytes | undefined,
  ): Promise<IntakeResultDto> {
    const url = this.webAddress(dto.url);
    const source = await this.usableSource(user, dto.sourceKey);
    if (!screenshot && source.category === SOCIAL_CATEGORY) {
      throw new AppException('SCREENSHOT_REQUIRED', 'A social-media link needs a screenshot', 422);
    }

    let result: IntakeResultDto;
    if (screenshot) {
      const type = detectFileType(screenshot.buffer);
      if (!type || type.mimeType === 'application/pdf') {
        throw invalid('screenshot must be a JPEG, PNG or WebP image');
      }
      // Marked, so the collector does not take the link itself as already fetched.
      const document = await this.archive(source, `${url}#gsx-intake`, screenshot.buffer, type, {
        ...(dto.note ? { note: dto.note } : {}),
      });
      result = await this.open(user, 'manual_link', source, document, true);
      // The page itself is kept too, when it can be fetched without a login.
      if (!result.duplicate) {
        await this.queue.enqueue(this.snapshot, { intakeItemId: result.intakeItemId, url });
      }
    } else {
      // The note has nowhere to live without a document; the audit entry below keeps it.
      const id = randomUUID();
      await this.intake.createSubmitted({
        id,
        route: 'manual_link',
        sourceId: source.id,
        submittedBy: user.id,
        createdBy: user.id,
      });
      try {
        await this.queue.enqueue(this.snapshot, { intakeItemId: id, url });
      } catch (error) {
        // Nothing else knows the address, so the item cannot be picked up later.
        await this.intake.update(id, { status: 'failed', error: 'snapshot_not_queued' });
        throw error;
      }
      result = { intakeItemId: id, documentId: null, duplicate: false };
    }

    this.audit.capture({
      entityType: 'IntakeItem',
      entityId: result.intakeItemId,
      after: {
        route: 'manual_link',
        sourceKey: source.key,
        url,
        note: dto.note ?? null,
        ...result,
      },
    });
    return result;
  }

  async upload(
    user: AuthUser,
    dto: UploadIntakeDto,
    files: UploadedBytes[],
  ): Promise<UploadResultDto> {
    const listedDate = this.dateSeen(dto.dateSeen);
    const source = await this.usableSource(user, dto.sourceKey);
    if (files.length === 0) throw invalid('at least one file is required');
    // Every file is checked before the first is stored, so a bad one leaves nothing half done.
    const typed = files.map((file, index) => {
      const type = detectFileType(file.buffer);
      if (!type) throw invalid(`file ${index + 1} must be a PDF or a JPEG, PNG or WebP image`);
      return { body: file.buffer, type };
    });

    const extra: Record<string, string> = {
      dateSeen: dto.dateSeen,
      ...(dto.location ? { location: dto.location } : {}),
    };
    const items: IntakeResultDto[] = [];
    for (const { body, type } of typed) {
      const document = await this.archive(source, null, body, type, extra, listedDate);
      items.push(await this.open(user, dto.kind, source, document, false));
    }
    this.audit.capture({
      entityType: 'IntakeItem',
      entityId: items[0]!.intakeItemId,
      after: { route: dto.kind, sourceKey: source.key, items },
    });
    return { items };
  }

  /** An upload has no address of its own, so it is named by its source and bytes. */
  private archive(
    source: Source,
    url: string | null,
    body: Buffer,
    type: FileType,
    extra: Record<string, string>,
    listedDate?: Date,
  ): Promise<StoredDocument> {
    return this.store.store(
      {
        source,
        originUrl: url ?? `urn:gsx:${source.key}:sha256:${sha256Of(body)}`,
        body,
        mimeType: type.mimeType,
        extension: type.extension,
        listedDate,
        extra,
      },
      new Date(),
    );
  }

  /** One item per document. The render job is queued again for a repeat that never got that far. */
  private async open(
    user: AuthUser,
    route: IntakeRoute,
    source: Source,
    document: StoredDocument,
    isScreenshot: boolean,
  ): Promise<IntakeResultDto> {
    const id = randomUUID();
    const created = await this.intake.createSubmitted({
      id,
      route,
      sourceId: source.id,
      documentId: document.id,
      ...(isScreenshot ? { screenshotKey: document.storageKey } : {}),
      submittedBy: user.id,
      createdBy: user.id,
    });
    const item = await this.intake.findByDocumentId(document.id);
    if (!item) throw new Error('Intake item was not stored');
    await this.queue.enqueue(this.render, { intakeItemId: item.id });
    return { intakeItemId: item.id, documentId: document.id, duplicate: !created };
  }

  private async usableSource(user: AuthUser, key: string): Promise<Source> {
    const source = await this.sources.findByKey(key);
    if (!source) throw new AppException('SOURCE_NOT_FOUND', 'Source not found', 404, { key });
    await this.access.assertAllowed(user, source.cityId);
    return source;
  }

  private webAddress(value: string): string {
    // The polite client's address guard checks the resolved address again in the worker.
    if (!isCollectableLink(value)) throw invalid('url must be a public http or https address');
    const url = new URL(value);
    if (url.username || url.password) throw invalid('url must not carry a user name or password');
    url.hash = '';
    return url.href;
  }

  private dateSeen(value: string): Date {
    try {
      parseIsoDate(value);
    } catch {
      throw invalid('dateSeen must be a calendar date');
    }
    if (value > istDate(new Date())) throw invalid('dateSeen cannot be in the future');
    return new Date(`${value}T00:00:00Z`);
  }
}
