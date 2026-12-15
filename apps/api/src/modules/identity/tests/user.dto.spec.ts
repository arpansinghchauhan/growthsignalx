import type { User } from '../../../core/database/generated/client';
import { toUserDto } from '../dto/user.dto';

describe('toUserDto', () => {
  const user: User = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'a@example.org',
    name: 'A',
    passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$SECRETHASH',
    role: 'admin',
    totpSecret: 'v1.SEALEDSECRET',
    totpEnabled: true,
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: new Date('2026-12-20T00:00:00Z'),
    failedLoginCount: 3,
    failedWindowStart: new Date(),
    lockedUntil: new Date(),
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date(),
    createdBy: 'someone',
    updatedBy: 'someone',
    deletedAt: null,
  };

  it('serialises without the hash, the secret or any internal column', () => {
    const text = JSON.stringify(toUserDto(user));
    for (const secret of [
      'SECRETHASH',
      'SEALEDSECRET',
      'passwordHash',
      'totpSecret',
      'failedLoginCount',
      'lockedUntil',
      'createdBy',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(toUserDto(user)).sort()).toEqual([
      'createdAt',
      'email',
      'id',
      'isActive',
      'lastLoginAt',
      'mustChangePassword',
      'name',
      'role',
      'totpEnabled',
    ]);
  });
});
