import { Injectable } from '@nestjs/common';
import { RequestContextService } from '../../../core/context/request-context.service';
import { BaseRepository } from '../../../core/database/base.repository';
import type { User, UserRole } from '../../../core/database/generated/client';
import { PrismaService } from '../../../core/database/prisma.service';

export interface NewUser {
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  createdBy: string | null;
}

export interface UserChanges {
  name?: string;
  role?: UserRole;
  isActive?: boolean;
  passwordHash?: string;
  mustChangePassword?: boolean;
  totpSecret?: string | null;
  totpEnabled?: boolean;
}

@Injectable()
export class UserRepository extends BaseRepository<User> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContextService,
  ) {
    super(prisma.user, 'User', context);
  }

  /** `email` must already be lower-case. */
  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { email, deletedAt: null } });
  }

  /** The unique index counts deleted accounts too, so a deleted address stays taken. */
  async emailTaken(email: string): Promise<boolean> {
    return (await this.prisma.user.count({ where: { email } })) > 0;
  }

  create(data: NewUser): Promise<User> {
    return this.prisma.user.create({ data: { ...data, updatedBy: data.createdBy } });
  }

  update(id: string, changes: UserChanges): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { ...changes, updatedBy: this.context.get()?.userId ?? null },
    });
  }

  countActiveAdmins(): Promise<number> {
    return this.prisma.user.count({
      where: { role: 'admin', isActive: true, deletedAt: null },
    });
  }

  /** Start a new failure window when the old one has ended. */
  async startFailureWindowIfStale(id: string, now: Date, windowMs: number): Promise<void> {
    await this.prisma.user.updateMany({
      where: {
        id,
        OR: [
          { failedWindowStart: null },
          { failedWindowStart: { lt: new Date(now.getTime() - windowMs) } },
        ],
      },
      data: { failedLoginCount: 0, failedWindowStart: now },
    });
  }

  /** Atomic, so parallel guesses cannot slip past the limit. Returns the new count. */
  async incrementFailures(id: string): Promise<number> {
    const user = await this.prisma.user.update({
      where: { id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    return user.failedLoginCount;
  }

  async lock(id: string, until: Date): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { lockedUntil: until, failedLoginCount: 0, failedWindowStart: null },
    });
  }

  async recordLogin(id: string, now: Date): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { lastLoginAt: now, failedLoginCount: 0, failedWindowStart: null, lockedUntil: null },
    });
  }
}
