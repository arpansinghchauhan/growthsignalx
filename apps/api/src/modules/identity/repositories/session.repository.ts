import { Injectable } from '@nestjs/common';
import type { Session } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

export interface NewSession {
  userId: string;
  refreshTokenHash: string;
  expiresAt: Date;
  userAgent: string | null;
  ip: string | null;
}

/** Sessions are never deleted: a revoked one stays as the record of the login. */
@Injectable()
export class SessionRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: NewSession): Promise<Session> {
    return this.prisma.session.create({ data });
  }

  findById(id: string): Promise<Session | null> {
    return this.prisma.session.findUnique({ where: { id } });
  }

  /**
   * Swaps the refresh token hash only if the presented one is still the current one of a live
   * session, in one statement, so two requests with the same token cannot both win.
   */
  async rotate(
    id: string,
    currentHash: string,
    nextHash: string,
    expiresAt: Date,
    now: Date,
  ): Promise<boolean> {
    const { count } = await this.prisma.session.updateMany({
      where: { id, refreshTokenHash: currentHash, revokedAt: null, expiresAt: { gt: now } },
      data: { refreshTokenHash: nextHash, expiresAt },
    });
    return count === 1;
  }

  async revoke(id: string, now: Date): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  /** Ends every live session of a user, except `keepId` when given. */
  async revokeAllForUser(userId: string, now: Date, keepId?: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, ...(keepId ? { id: { not: keepId } } : {}) },
      data: { revokedAt: now },
    });
  }
}
