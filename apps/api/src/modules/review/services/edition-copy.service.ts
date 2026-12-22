import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../core/auth/auth-user';
import { AppException } from '../../../core/exceptions/app.exception';
import { AuditService } from '../../audit/services/audit.service';
import { hasPersonalData } from '../../processing/pii/personal-data';
import { unsupportedFigures } from '../gate/publish-gate';
import { EditCopyDto, EditionCopiesDto, EditionCopyDto, RevisionDto } from '../dto/review.dto';
import {
  EditionReviewRepository,
  type CopyPatch,
  type CopyWrite,
} from '../repositories/edition-review.repository';
import type { LockRequest } from '../repositories/review.repository';
import { PublishGateService } from './publish-gate.service';
import { RecordAccess } from './record-access';

const TEXT_FIELDS = ['title', 'summary', 'whyItMatters', 'whatToDo'] as const;

/** An empty text clears the field. */
const clean = (value: string | undefined): string | null | undefined =>
  value === undefined ? undefined : value.trim() || null;

/** The edition copies tab: one column per edition, each approved on its own (Feature005 §5, ADR-0010). */
@Injectable()
export class EditionCopyService {
  constructor(
    private readonly repository: EditionReviewRepository,
    private readonly gate: PublishGateService,
    private readonly access: RecordAccess,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, recordId: string): Promise<EditionCopiesDto> {
    const record = await this.access.allowed(user, recordId);
    const [gates, editions, copies] = await Promise.all([
      this.gate.checkAll(recordId),
      this.repository.listEditions(),
      this.repository.copies(recordId),
    ]);
    return {
      recordId,
      version: record.version,
      revision: record.updatedAt.toISOString(),
      editions: editions.map((edition) => {
        const copy = copies.find((row) => row.editionId === edition.id) ?? null;
        const gated = gates.find((row) => row.editionId === edition.id);
        return {
          editionId: edition.id,
          slug: edition.slug,
          name: edition.name,
          editionStatus: edition.status,
          language: edition.defaultLanguage,
          bannedWords: edition.bannedWords,
          copy: copy && copyDto(copy),
          gate: gated!.result,
        };
      }),
    };
  }

  async edit(
    user: AuthUser,
    recordId: string,
    editionId: string,
    dto: EditCopyDto,
  ): Promise<EditionCopiesDto> {
    const record = await this.access.allowed(user, recordId);
    const edition = await this.edition(editionId);
    const patch: CopyPatch = {
      fits: dto.fits,
      fitReason: clean(dto.fitReason),
      title: clean(dto.title),
      summary: clean(dto.summary),
      whyItMatters: clean(dto.whyItMatters),
      whatToDo: clean(dto.whatToDo),
    };
    const changed = Object.entries(patch)
      .filter(([, value]) => value !== undefined)
      .map(([name]) => name);
    if (changed.length === 0) {
      throw new AppException('VALIDATION_FAILED', 'Validation failed', 400, {
        errors: ['change at least one field'],
      });
    }
    const texts = TEXT_FIELDS.flatMap((name) => (patch[name] ? [patch[name] as string] : []));
    if (texts.some((text) => hasPersonalData(text))) {
      throw new AppException(
        'PERSONAL_DATA_NOT_ALLOWED',
        'Phone numbers, Aadhaar numbers and private addresses cannot be saved',
        400,
      );
    }
    // A copy states nothing the record's evidence does not: a new figure is a new fact.
    const unsupported = unsupportedFigures(
      { status: 'draft', fits: true, ...onlyTexts(patch) },
      record.evidence,
    );
    if (unsupported.length > 0) {
      throw new AppException(
        'EVIDENCE_REQUIRED',
        "A figure in this copy is not in the record's evidence",
        400,
        { figures: unsupported.map((figure) => (figure.length > 9 ? '[long number]' : figure)) },
      );
    }
    const request = this.access.lockRequest(user, recordId, dto.revision);
    await this.settle(
      request,
      await this.repository.saveCopy(request, editionId, edition.defaultLanguage, patch),
    );
    this.audit.capture({
      entityType: 'Record',
      entityId: recordId,
      after: { edition: edition.slug, copyFieldsChanged: changed },
    });
    return this.list(user, recordId);
  }

  /** Approving a copy runs the gate with rule 6 asking only that the copy is ready for approval. */
  async approve(
    user: AuthUser,
    recordId: string,
    editionId: string,
    { revision }: RevisionDto,
  ): Promise<EditionCopiesDto> {
    await this.access.allowed(user, recordId);
    const gate = await this.gate.assert(recordId, editionId, { copyApproval: true });
    if (gate.copyStatus !== 'draft' || gate.copyVersion === null) {
      throw new AppException(
        'RECORD_INVALID_TRANSITION',
        'Only a draft copy can be approved',
        409,
        {
          copyStatus: gate.copyStatus,
        },
      );
    }
    const request = this.access.lockRequest(user, recordId, revision);
    await this.settle(
      request,
      await this.repository.setCopyStatus(
        request,
        editionId,
        { recordVersion: gate.recordVersion, copyVersion: gate.copyVersion },
        'draft',
        'approved',
      ),
    );
    this.audit.capture({
      entityType: 'Record',
      entityId: recordId,
      after: { edition: gate.slug, copy: 'approved' },
    });
    return this.list(user, recordId);
  }

  /** Takes an approved copy back to draft, for an editor who wants to change it. */
  async unapprove(
    user: AuthUser,
    recordId: string,
    editionId: string,
    { revision }: RevisionDto,
  ): Promise<EditionCopiesDto> {
    const record = await this.access.allowed(user, recordId);
    const edition = await this.edition(editionId);
    const copy = (await this.repository.copies(recordId)).find(
      (row) => row.editionId === editionId,
    );
    if (copy?.status !== 'approved') {
      throw new AppException(
        'RECORD_INVALID_TRANSITION',
        'Only an approved copy can be taken back',
        409,
        {
          copyStatus: copy?.status ?? null,
        },
      );
    }
    const request = this.access.lockRequest(user, recordId, revision);
    await this.settle(
      request,
      await this.repository.setCopyStatus(
        request,
        editionId,
        { recordVersion: record.version, copyVersion: copy.version },
        'approved',
        'draft',
      ),
    );
    this.audit.capture({
      entityType: 'Record',
      entityId: recordId,
      after: { edition: edition.slug, copy: 'draft' },
    });
    return this.list(user, recordId);
  }

  private async edition(editionId: string) {
    const edition = (await this.repository.listEditions()).find((row) => row.id === editionId);
    if (!edition) throw new AppException('NOT_FOUND', 'Edition not found', 404, { editionId });
    return edition;
  }

  private async settle(request: LockRequest, result: CopyWrite): Promise<void> {
    if (result === 'refused') await this.access.refuse(request);
    if (result === 'stale') {
      throw new AppException('RECORD_CHANGED', 'The record changed since it was loaded', 409);
    }
    if (result === 'published') {
      throw new AppException(
        'RECORD_INVALID_TRANSITION',
        'A published copy changes only through a correction',
        409,
      );
    }
  }
}

function onlyTexts(patch: CopyPatch) {
  return {
    title: patch.title ?? null,
    summary: patch.summary ?? null,
    whyItMatters: patch.whyItMatters ?? null,
    whatToDo: patch.whatToDo ?? null,
  };
}

function copyDto(copy: {
  fits: boolean;
  fitReason: string | null;
  title: string | null;
  summary: string | null;
  whyItMatters: string | null;
  whatToDo: string | null;
  language: string;
  status: string;
  version: number;
}): EditionCopyDto {
  return {
    fits: copy.fits,
    fitReason: copy.fitReason,
    title: copy.title,
    summary: copy.summary,
    whyItMatters: copy.whyItMatters,
    whatToDo: copy.whatToDo,
    language: copy.language,
    status: copy.status,
    version: copy.version,
  };
}
