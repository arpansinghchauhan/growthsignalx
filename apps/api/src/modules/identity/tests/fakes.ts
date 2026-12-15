import { randomUUID } from 'node:crypto';
import type { Session, User } from '../../../core/database/generated/client';
import type { NewUser, UserChanges } from '../repositories/user.repository';
import type { NewSession } from '../repositories/session.repository';

/** The User table in memory, with the behaviour of UserRepository. */
export class FakeUserRepository {
  rows: User[] = [];

  async findById(id: string) {
    return this.rows.find((u) => u.id === id && !u.deletedAt) ?? null;
  }

  async findByIdOrThrow(id: string) {
    const user = await this.findById(id);
    if (!user) throw Object.assign(new Error('not found'), { code: 'NOT_FOUND' });
    return user;
  }

  async findByEmail(email: string) {
    return this.rows.find((u) => u.email === email && !u.deletedAt) ?? null;
  }

  async emailTaken(email: string) {
    return this.rows.some((u) => u.email === email);
  }

  async findMany({ page = 1, limit = 20 }: { page?: number; limit?: number }) {
    const live = this.rows.filter((u) => !u.deletedAt);
    return { items: live.slice((page - 1) * limit, page * limit), total: live.length, page, limit };
  }

  async create(data: NewUser) {
    const now = new Date();
    const user: User = {
      id: randomUUID(),
      ...data,
      totpSecret: null,
      totpEnabled: false,
      isActive: true,
      mustChangePassword: true,
      lastLoginAt: null,
      failedLoginCount: 0,
      failedWindowStart: null,
      lockedUntil: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: data.createdBy,
      deletedAt: null,
    };
    this.rows.push(user);
    return user;
  }

  async update(id: string, changes: UserChanges) {
    const user = await this.findByIdOrThrow(id);
    for (const [key, value] of Object.entries(changes)) {
      if (value !== undefined) Object.assign(user, { [key]: value });
    }
    return user;
  }

  async softDelete(id: string) {
    (await this.findByIdOrThrow(id)).deletedAt = new Date();
  }

  async countActiveAdmins() {
    return this.rows.filter((u) => u.role === 'admin' && u.isActive && !u.deletedAt).length;
  }

  async startFailureWindowIfStale(id: string, now: Date, windowMs: number) {
    const user = await this.findByIdOrThrow(id);
    if (!user.failedWindowStart || user.failedWindowStart.getTime() < now.getTime() - windowMs) {
      user.failedLoginCount = 0;
      user.failedWindowStart = now;
    }
  }

  async incrementFailures(id: string) {
    return ++(await this.findByIdOrThrow(id)).failedLoginCount;
  }

  async lock(id: string, until: Date) {
    Object.assign(await this.findByIdOrThrow(id), {
      lockedUntil: until,
      failedLoginCount: 0,
      failedWindowStart: null,
    });
  }

  async recordLogin(id: string, now: Date) {
    Object.assign(await this.findByIdOrThrow(id), {
      lastLoginAt: now,
      failedLoginCount: 0,
      failedWindowStart: null,
      lockedUntil: null,
    });
  }
}

/** The Session table in memory, with the behaviour of SessionRepository. */
export class FakeSessionRepository {
  rows: Session[] = [];

  async create(data: NewSession) {
    const session: Session = { id: randomUUID(), ...data, revokedAt: null, createdAt: new Date() };
    this.rows.push(session);
    return session;
  }

  async findById(id: string) {
    return this.rows.find((s) => s.id === id) ?? null;
  }

  async rotate(id: string, currentHash: string, nextHash: string, expiresAt: Date, now: Date) {
    const session = await this.findById(id);
    if (
      !session ||
      session.refreshTokenHash !== currentHash ||
      session.revokedAt ||
      session.expiresAt <= now
    ) {
      return false;
    }
    Object.assign(session, { refreshTokenHash: nextHash, expiresAt });
    return true;
  }

  async revoke(id: string, now: Date) {
    const session = await this.findById(id);
    if (session && !session.revokedAt) session.revokedAt = now;
  }

  async revokeAllForUser(userId: string, now: Date, keepId?: string) {
    for (const s of this.rows) {
      if (s.userId === userId && !s.revokedAt && s.id !== keepId) s.revokedAt = now;
    }
  }
}
