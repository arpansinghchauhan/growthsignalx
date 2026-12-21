import { Injectable } from '@nestjs/common';
import type {
  ContentType,
  Pillar,
  Prisma,
  RecordScope,
  SourceTier,
} from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { attemptsAt, formatPiiMarker, parsePiiMarker } from '../pii/pii-marker';

export interface NewDraftRecord {
  id: string;
  slug: string;
  contentType: ContentType;
  pillar: Pillar;
  scope: RecordScope;
  issuingBody: string | null;
  tags: string[];
  titleHi: string;
  summaryHi: string | null;
  whatToDoHi: string | null;
  suggestedAudiences: string[];
  suggestedAreas: string[];
  visualPotential: boolean;
}

export interface NewEvidence {
  fieldName: string;
  value: Prisma.InputJsonValue;
  pageNumber: number;
  quote: string;
}

export interface DraftLink {
  intakeItemId: string;
  documentId: string;
  sourceId: string | null;
  tier: SourceTier | null;
  intakeUpdate: {
    tokensIn: number;
    tokensOut: number;
    promptVersion: string;
    model: string;
  };
}

export interface RecordForPii {
  id: string;
  slug: string;
  lifecycle: string;
  publishedAt: Date | null;
  version: number;
  /** Moves on EVERY write to the record; the content snapshot the check read (an incomplete write does not move `version`). */
  updatedAt: Date;
  /** A complete check's certificate: valid only while `piiCheckedVersion` equals `version`. */
  piiCheckedAt: Date | null;
  piiCheckedVersion: number | null;
  titleHi: string;
  summaryHi: string | null;
  whatToDoHi: string | null;
  issuingBody: string | null;
  tags: string[];
  suggestedAudiences: string[];
  suggestedAreas: string[];
  hasPersonalDataRisk: boolean;
  evidence: { id: string; fieldName: string; value: Prisma.JsonValue; quote: string }[];
  /** Every source document the record rests on, through its sources AND its evidence (not only through intake links). */
  sourceDocumentIds: string[];
}

/** The attempt this run reserved, pinned for the whole run: every later write is validated against it. */
export interface PiiPin {
  recordId: string;
  version: number;
  attempt: number;
}

export type AttemptReservation =
  | { status: 'reserved'; attempt: number }
  /** The record is gone, certified, changed, or no longer linked to the intake item: nothing to do. */
  | { status: 'obsolete' }
  /** The attempts at this record version are used up: no model work. */
  | { status: 'terminal' };

/** The scrubbed text of a record and what happens to each evidence row (Feature004 §4 step 4). */
export interface PiiUpdate {
  /** A new readable slug, only ever for a draft that has never been published. */
  slug?: string;
  titleHi: string;
  summaryHi: string | null;
  whatToDoHi: string | null;
  issuingBody: string | null;
  tags: string[];
  suggestedAudiences: string[];
  suggestedAreas: string[];
  hasPersonalDataRisk: boolean;
  /** Rows whose quote held personal data: the quote is replaced. */
  evidenceQuotes: { id: string; quote: string }[];
  /** Rows whose value held personal data: the row is removed, so no field carries the value. */
  evidenceDeleteIds: string[];
}

/** The snapshot the model analysed; the write is refused if the record has moved on since. */
export class PiiStaleSnapshotError extends Error {
  constructor() {
    super('pii: record changed since it was analysed');
  }
}

export interface PiiSideEffects {
  /** What the analysis was based on: version and publication state at read time. */
  expected: { version: number; updatedAt: Date; lifecycle: string; publishedAt: Date | null };
  /** Every source document the check read (a merged record has several); flagged together. */
  documentIds: string[];
  flagDocuments: boolean;
  /** One update per intake item that points at the record. */
  intakeUpdates: {
    intakeItemId: string;
    data: {
      rawText: string | null;
      promptVersion: string;
      model: string;
      tokensIn: number;
      tokensOut: number;
    };
  }[];
  /**
   * Why the check did not certify, written as the durable marker under the record lock and never over a higher attempt count
   * (a slow, stale writer cannot lower the counter). `null` when complete: the markers are cleared.
   */
  outcome: { reason: string; attempts: number } | null;
  /** True only when EVERY source document was read completely and nothing contradicted. */
  complete: boolean;
  /**
   * A published or ever-published record: its public text, evidence and slug are NOT written (they change only through
   * Feature005's editor flow). Only private effects (flags, risk, intake text) are saved.
   */
  contentFrozen: boolean;
}

/** Writes a draft record, its evidence and links, and closes the intake item, in one transaction. */
@Injectable()
export class RecordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createDraft(
    record: NewDraftRecord,
    evidence: NewEvidence[],
    link: DraftLink,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.record.create({ data: record });
      if (evidence.length > 0) {
        await tx.recordFieldEvidence.createMany({
          data: evidence.map((entry) => ({
            recordId: record.id,
            fieldName: entry.fieldName,
            value: entry.value,
            documentId: link.documentId,
            pageNumber: entry.pageNumber,
            quote: entry.quote,
            extractedBy: 'model' as const,
          })),
        });
      }
      if (link.sourceId && link.tier) {
        await tx.recordSource.create({
          data: {
            recordId: record.id,
            sourceId: link.sourceId,
            documentId: link.documentId,
            tier: link.tier,
            role: 'primary',
          },
        });
      }
      await tx.intakeItem.update({
        where: { id: link.intakeItemId },
        data: { recordId: record.id, status: 'linked', error: null, ...link.intakeUpdate },
      });
    });
  }

  async findForPii(id: string): Promise<RecordForPii | null> {
    const found = await this.prisma.record.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        slug: true,
        lifecycle: true,
        publishedAt: true,
        version: true,
        updatedAt: true,
        piiCheckedAt: true,
        piiCheckedVersion: true,
        titleHi: true,
        summaryHi: true,
        whatToDoHi: true,
        issuingBody: true,
        tags: true,
        suggestedAudiences: true,
        suggestedAreas: true,
        hasPersonalDataRisk: true,
        evidence: {
          select: { id: true, fieldName: true, value: true, quote: true, documentId: true },
        },
        sources: { select: { documentId: true } },
      },
    });
    if (!found) return null;
    const { sources, ...rest } = found;
    const documentIds = new Set<string>();
    for (const row of sources) if (row.documentId) documentIds.add(row.documentId);
    for (const row of found.evidence) documentIds.add(row.documentId);
    return {
      ...rest,
      evidence: found.evidence.map(({ id, fieldName, value, quote }) => ({
        id,
        fieldName,
        value,
        quote,
      })),
      sourceDocumentIds: [...documentIds],
    };
  }

  /**
   * Reserves one attempt of the personal-data check at `version`, BEFORE any model work, in one transaction that holds the
   * record's row lock. Concurrent and duplicate jobs (any producer, any intake item of the record) are serialized here: each
   * gets the next attempt number, and once `max` attempts exist at this version the answer is `terminal` and no model is called.
   * It also re-validates the identity the job was started with: the record must be live, uncertified, still at `version`, and
   * the intake item must still be linked to it. The counter is written to every intake item of the record.
   */
  async reserveAttempt(
    recordId: string,
    intakeItemId: string,
    version: number,
    max: number,
  ): Promise<AttemptReservation> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          version: number;
          deletedAt: Date | null;
          piiCheckedAt: Date | null;
          piiCheckedVersion: number | null;
        }[]
      >`SELECT "version", "deletedAt", "piiCheckedAt", "piiCheckedVersion" FROM "Record" WHERE "id" = ${recordId}::uuid FOR UPDATE`;
      const row = rows[0];
      if (!row || row.deletedAt !== null || row.version !== version) return { status: 'obsolete' };
      if (row.piiCheckedAt !== null && row.piiCheckedVersion === row.version)
        return { status: 'obsolete' };
      const linked = await tx.intakeItem.findFirst({
        where: { id: intakeItemId, recordId },
        select: { id: true },
      });
      if (!linked) return { status: 'obsolete' };
      const items = await tx.intakeItem.findMany({ where: { recordId }, select: { error: true } });
      const used = attemptsAt(
        items.map((item) => item.error),
        version,
      );
      if (used >= max) return { status: 'terminal' };
      const attempt = used + 1;
      await tx.intakeItem.updateMany({
        where: { recordId },
        data: {
          error: formatPiiMarker({
            kind: 'attempt',
            reason: 'started',
            attempts: attempt,
            version,
          }),
        },
      });
      return { status: 'reserved', attempt };
    });
  }

  /**
   * Records how a pinned attempt ended without certifying (a failure before anything was saved, a missing document). Under the
   * record lock; a no-op when the record has moved on from the pinned version or is gone, so a late failure of version N can never
   * charge version N+1 or another record, and it never lowers a higher attempt count. Returns whether anything was written.
   */
  async recordPiiOutcome(
    pin: PiiPin,
    outcome: { kind: 'failed' | 'incomplete'; reason: string; attempts: number },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { version: number; deletedAt: Date | null }[]
      >`SELECT "version", "deletedAt" FROM "Record" WHERE "id" = ${pin.recordId}::uuid FOR UPDATE`;
      const row = rows[0];
      if (!row || row.deletedAt !== null || row.version !== pin.version) return false;
      await writeOutcome(tx, pin.recordId, pin.version, outcome);
      return true;
    });
  }

  /**
   * One transaction: the record text, its evidence, the document flag and the intake item change
   * together or not at all. Risk only goes up. `complete` marks the check finished at the
   * record's current version; an incomplete run saves the stripped text and the flags, but leaves
   * the record unchecked.
   */
  async applyPii(id: string, update: PiiUpdate, side: PiiSideEffects): Promise<void> {
    const { evidenceQuotes, evidenceDeleteIds, hasPersonalDataRisk, ...stripped } = update;
    const text = side.contentFrozen ? {} : stripped;
    await this.prisma.$transaction(async (tx) => {
      // Compare-and-set, before any other row is touched. The model ran outside this transaction, so
      // only the snapshot it read may be written or certified. The write advances `version`: two checks
      // that read the same version cannot both win, and any later change to the record (a merge, an
      // edit) moves the version past the one this check certifies, so the certificate goes stale.
      // The snapshot is the (version, updatedAt) pair: an incomplete check does not move `version`, but it does write the record,
      // so a check that read the content before it fails here and retries on a fresh read. It can never put back text that an
      // overlapping check has already stripped.
      const { version, updatedAt, lifecycle, publishedAt } = side.expected;
      // One strictly increasing value for BOTH writes of this transaction (the clock may not have advanced, or may have gone back).
      const nextUpdatedAt = new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
      const moved = await tx.record.updateMany({
        where: {
          id,
          version,
          updatedAt,
          lifecycle: lifecycle as never,
          publishedAt,
          deletedAt: null,
        },
        data: {
          updatedAt: nextUpdatedAt,
          ...text,
          ...(hasPersonalDataRisk ? { hasPersonalDataRisk: true } : {}),
          // Only a COMPLETE check moves the version (it certifies the new one). An incomplete one leaves it, so attempts
          // at one version can be counted and a later change (a merge) makes the history stale.
          ...(side.complete ? { version: { increment: 1 } } : {}),
        },
      });
      if (moved.count !== 1) throw new PiiStaleSnapshotError();
      if (!side.contentFrozen && evidenceDeleteIds.length > 0) {
        await tx.recordFieldEvidence.deleteMany({
          where: { recordId: id, id: { in: evidenceDeleteIds } },
        });
      }
      for (const row of side.contentFrozen ? [] : evidenceQuotes) {
        await tx.recordFieldEvidence.update({
          where: { id: row.id },
          data: { quote: row.quote },
        });
      }
      if (side.flagDocuments) {
        await tx.document.updateMany({
          where: { id: { in: side.documentIds } },
          data: { containsPersonalData: true },
        });
      }
      for (const row of side.intakeUpdates) {
        await tx.intakeItem.update({ where: { id: row.intakeItemId }, data: row.data });
      }
      if (side.complete) {
        await tx.intakeItem.updateMany({ where: { recordId: id }, data: { error: null } });
      } else if (side.outcome) {
        await writeOutcome(tx, id, side.expected.version, {
          kind: 'incomplete',
          reason: side.outcome.reason,
          attempts: side.outcome.attempts,
        });
      }
      await tx.record.update({
        where: { id },
        data: side.complete
          ? { piiCheckedAt: new Date(), piiCheckedVersion: version + 1, updatedAt: nextUpdatedAt }
          : { piiCheckedAt: null, piiCheckedVersion: null, updatedAt: nextUpdatedAt },
      });
    });
  }
}

/** Writes the outcome marker to every intake item of the record, never over a higher attempt count at the same version. */
async function writeOutcome(
  tx: Prisma.TransactionClient,
  recordId: string,
  version: number,
  outcome: { kind: 'failed' | 'incomplete'; reason: string; attempts: number },
): Promise<void> {
  const items = await tx.intakeItem.findMany({
    where: { recordId },
    select: { id: true, error: true },
  });
  for (const item of items) {
    const current = parsePiiMarker(item.error);
    if (current && current.version === version && current.attempts > outcome.attempts) continue;
    await tx.intakeItem.update({
      where: { id: item.id },
      data: { error: formatPiiMarker({ ...outcome, version }) },
    });
  }
}
