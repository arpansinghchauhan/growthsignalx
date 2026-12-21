import { Injectable } from '@nestjs/common';
import type { Document, Prisma } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

export interface NewDocument {
  id: string;
  sourceId: string;
  originUrl: string;
  fetchedAt: Date;
  sha256: string;
  mimeType: string;
  storageKey: string;
  sizeBytes: number;
  titleRaw: string | null;
  listedDate: Date | null;
  listingExtra: Prisma.InputJsonObject | null;
}

/** Documents are immutable: this repository can add one, read, and record its rendered pages. */
@Injectable()
export class DocumentRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Document | null> {
    return this.prisma.document.findUnique({ where: { id } });
  }

  /**
   * The only change a stored document gets: where its page images are (Feature004 render step).
   * The original bytes and their hash are never touched.
   */
  async setPages(id: string, pageCount: number, pageImageKeys: string[]): Promise<void> {
    await this.prisma.document.update({ where: { id }, data: { pageCount, pageImageKeys } });
  }

  /** Feature004 pii step: a document that lists or names private people. Only ever set to true. */
  async markContainsPersonalData(id: string): Promise<void> {
    await this.prisma.document.update({ where: { id }, data: { containsPersonalData: true } });
  }

  /** The newest stored version of a document address. */
  latestByOriginUrl(originUrl: string): Promise<Document | null> {
    return this.prisma.document.findFirst({ where: { originUrl }, orderBy: { fetchedAt: 'desc' } });
  }

  findByOriginAndSha(originUrl: string, sha256: string): Promise<Document | null> {
    return this.prisma.document.findUnique({
      where: { originUrl_sha256: { originUrl, sha256 } },
    });
  }

  /**
   * Stores the row unless this address already has a document with this sha256. Returns false for
   * the duplicate, also when another worker stored it a moment earlier.
   */
  async createIfNew(data: NewDocument): Promise<boolean> {
    const { listingExtra, ...rest } = data;
    const { count } = await this.prisma.document.createMany({
      data: [{ ...rest, ...(listingExtra ? { listingExtra } : {}) }],
      skipDuplicates: true,
    });
    return count === 1;
  }
}
