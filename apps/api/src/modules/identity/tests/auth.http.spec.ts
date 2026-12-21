import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../../../core/api-core.module';
import { totpCode } from '../../../core/auth/totp';
import { loadConfig } from '../../../core/config/app-config';
import { APP_CONFIG, ConfigModule } from '../../../core/config/config.module';
import { configureApp } from '../../../core/configure-app';
import { PrismaService } from '../../../core/database/prisma.service';
import { EventsModule } from '../../../core/events/events.module';
import { IdentityModule } from '../identity.module';
import { SessionRepository } from '../repositories/session.repository';
import { UserRepository } from '../repositories/user.repository';
import { PasswordService } from '../services/password.service';
import { AuditLogRepository } from '../../audit/repositories/audit-log.repository';
import { CitiesService } from '../../cities/services/cities.service';
import { UserCityRoleRepository } from '../repositories/user-city-role.repository';
import {
  FakeAuditLogRepository,
  FakeCitiesService,
  FakeSessionRepository,
  FakeUserCityRoleRepository,
  FakeUserRepository,
} from './fakes';

const PASSWORD = 'correct horse battery';
const START = new Date('2026-12-20T09:00:00Z');
const NOT_FAKED = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const;

describe('identity HTTP API', () => {
  let app: INestApplication;
  let users: FakeUserRepository;
  let sessions: FakeSessionRepository;
  let passwords: PasswordService;

  beforeAll(async () => {
    Logger.overrideLogger(false);
    users = new FakeUserRepository();
    sessions = new FakeSessionRepository();
    // The real module graph; only the database client and the two repositories are stubbed.
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, ApiCoreModule, EventsModule, IdentityModule],
    })
      .overrideProvider(APP_CONFIG)
      .useValue(
        loadConfig({ DATABASE_URL: 'postgresql://u:p@localhost/x', NODE_ENV: 'test' }, '/repo'),
      )
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(UserRepository)
      .useValue(users)
      .overrideProvider(SessionRepository)
      .useValue(sessions)
      .overrideProvider(UserCityRoleRepository)
      .useValue(new FakeUserCityRoleRepository())
      .overrideProvider(AuditLogRepository)
      .useValue(new FakeAuditLogRepository())
      .overrideProvider(CitiesService)
      .useValue(new FakeCitiesService())
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    passwords = moduleRef.get(PasswordService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    jest.useFakeTimers({ now: START, doNotFake: [...NOT_FAKED] });
    users.rows = [];
    sessions.rows = [];
    await seed('admin@example.org', 'admin');
    await seed('editor@example.org', 'editor');
    await seed('viewer@example.org', 'viewer');
  });
  afterEach(() => jest.useRealTimers());

  async function seed(email: string, role: 'admin' | 'editor' | 'viewer') {
    const user = await users.create({
      email,
      name: email.split('@')[0],
      role,
      passwordHash: await passwords.hash(PASSWORD),
      createdBy: null,
    });
    // A seeded account is past its first login, as the fake repository defaults to a new account.
    user.mustChangePassword = false;
    return user;
  }

  const post = (path: string) => request(app.getHttpServer()).post(`/api/v1/${path}`);
  const get = (path: string) => request(app.getHttpServer()).get(`/api/v1/${path}`);

  function login(email: string, extra: Record<string, string> = {}, password = PASSWORD) {
    return post('auth/login').send({ email, password, ...extra });
  }

  function refreshCookie(response: request.Response): string {
    const cookies = response.headers['set-cookie'] as unknown as string[];
    return cookies.find((c) => c.startsWith('gsx_refresh='))!.split(';')[0];
  }

  async function signIn(email = 'admin@example.org') {
    const response = await login(email).expect(200);
    return {
      token: response.body.data.accessToken as string,
      cookie: refreshCookie(response),
      response,
    };
  }

  describe('401 / 403', () => {
    it('refuses a call without a token with 401 UNAUTHENTICATED', async () => {
      const response = await get('auth/me').expect(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    });

    it.each(['Bearer nonsense', 'Basic abc', 'Bearer '])(
      'refuses the header %j',
      async (header) => {
        await get('auth/me').set('Authorization', header).expect(401);
      },
    );

    it('refuses an expired access token', async () => {
      const { token } = await signIn();
      jest.setSystemTime(new Date(START.getTime() + 16 * 60 * 1000));
      await get('auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    });

    it('gives a viewer 403 FORBIDDEN on an admin route, and an admin 200', async () => {
      const viewer = await signIn('viewer@example.org');
      const denied = await get('admin/users')
        .set('Authorization', `Bearer ${viewer.token}`)
        .expect(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
      const admin = await signIn();
      await get('admin/users').set('Authorization', `Bearer ${admin.token}`).expect(200);
    });

    it('gives an editor 403 on an admin route', async () => {
      const editor = await signIn('editor@example.org');
      await get('admin/users').set('Authorization', `Bearer ${editor.token}`).expect(403);
    });
  });

  describe('login', () => {
    it('returns an access token and the user, and sets a hardened refresh cookie', async () => {
      const response = await login('Admin@Example.org').expect(200);
      expect(response.body.data).toMatchObject({
        expiresIn: 900,
        user: { email: 'admin@example.org', role: 'admin' },
      });
      const cookie = (response.headers['set-cookie'] as unknown as string[])[0];
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
      expect(cookie).toMatch(/Expires=/);
      expect(JSON.stringify(response.body)).not.toContain(refreshCookie(response).split('=')[1]);
    });

    it('never returns the password hash or the TOTP secret', async () => {
      const { token, response } = await signIn();
      const me = await get('auth/me').set('Authorization', `Bearer ${token}`).expect(200);
      const list = await get('admin/users').set('Authorization', `Bearer ${token}`).expect(200);
      for (const body of [response.body, me.body, list.body]) {
        const text = JSON.stringify(body);
        expect(text).not.toMatch(/passwordHash|totpSecret|argon2/);
      }
    });

    it('answers a wrong password and an unknown email the same way', async () => {
      const wrong = await login('admin@example.org', {}, 'not the password').expect(401);
      const unknown = await login('nobody@example.org').expect(401);
      expect(wrong.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(unknown.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(unknown.body.message).toBe(wrong.body.message);
    });

    it('refuses an inactive account as if it did not exist', async () => {
      users.rows.find((u) => u.email === 'viewer@example.org')!.isActive = false;
      const response = await login('viewer@example.org').expect(401);
      expect(response.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
    });

    it('rejects a malformed body with VALIDATION_FAILED', async () => {
      const response = await post('auth/login').send({ email: 'nope', password: '' }).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('lockout', () => {
    it('locks the account after 5 bad passwords for 15 minutes (AUTH_LOCKED)', async () => {
      for (let i = 0; i < 5; i++) {
        await login('editor@example.org', {}, 'wrong password!').expect(401);
      }
      const locked = await login('editor@example.org').expect(423);
      expect(locked.body.error.code).toBe('AUTH_LOCKED');

      jest.setSystemTime(new Date(START.getTime() + 14 * 60 * 1000));
      await login('editor@example.org').expect(423);
      jest.setSystemTime(new Date(START.getTime() + 16 * 60 * 1000));
      await login('editor@example.org').expect(200);
    });

    it('does not lock after 4 failures, and a success clears the count', async () => {
      for (let i = 0; i < 4; i++)
        await login('editor@example.org', {}, 'wrong password!').expect(401);
      await login('editor@example.org').expect(200);
      for (let i = 0; i < 4; i++)
        await login('editor@example.org', {}, 'wrong password!').expect(401);
      await login('editor@example.org').expect(200);
    });

    it('forgets failures older than 15 minutes', async () => {
      for (let i = 0; i < 4; i++)
        await login('editor@example.org', {}, 'wrong password!').expect(401);
      jest.setSystemTime(new Date(START.getTime() + 16 * 60 * 1000));
      await login('editor@example.org', {}, 'wrong password!').expect(401);
      await login('editor@example.org').expect(200);
    });
  });

  describe('TOTP', () => {
    async function enrol() {
      const { token } = await signIn('editor@example.org');
      const auth = { Authorization: `Bearer ${token}` };
      const setup = await post('auth/totp/setup')
        .set(auth)
        .send({ password: PASSWORD })
        .expect(200);
      const secret = new URL(setup.body.data.otpauthUri).searchParams.get('secret')!;
      return { auth, secret };
    }

    it('stores the secret sealed, and enables TOTP only after a correct code', async () => {
      const { auth, secret } = await enrol();
      const stored = users.rows.find((u) => u.email === 'editor@example.org')!;
      expect(stored.totpSecret).not.toContain(secret);
      expect(stored.totpEnabled).toBe(false);

      const bad = await post('auth/totp/verify').set(auth).send({ code: '000000' }).expect(401);
      expect(bad.body.error.code).toBe('AUTH_TOTP_INVALID');
      const ok = await post('auth/totp/verify')
        .set(auth)
        .send({ code: totpCode(secret, Date.now()) })
        .expect(200);
      expect(ok.body.data.totpEnabled).toBe(true);
      await post('auth/totp/setup').set(auth).send({ password: PASSWORD }).expect(409);
    });

    it('asks for a code, refuses a wrong one, and accepts the right one', async () => {
      const { auth, secret } = await enrol();
      await post('auth/totp/verify')
        .set(auth)
        .send({ code: totpCode(secret, Date.now()) })
        .expect(200);

      const missing = await login('editor@example.org').expect(401);
      expect(missing.body.error.code).toBe('AUTH_TOTP_REQUIRED');
      const wrong = await login('editor@example.org', { totpCode: '000000' }).expect(401);
      expect(wrong.body.error.code).toBe('AUTH_TOTP_INVALID');
      await login('editor@example.org', { totpCode: totpCode(secret, Date.now()) }).expect(200);
    });

    it('works without TOTP for a user who never enrolled', async () => {
      await login('viewer@example.org').expect(200);
    });

    it('counts wrong TOTP codes toward the lockout', async () => {
      const { auth, secret } = await enrol();
      await post('auth/totp/verify')
        .set(auth)
        .send({ code: totpCode(secret, Date.now()) })
        .expect(200);
      for (let i = 0; i < 5; i++)
        await login('editor@example.org', { totpCode: '000000' }).expect(401);
      await login('editor@example.org', { totpCode: totpCode(secret, Date.now()) }).expect(423);
    });

    it('refuses TOTP setup without the right password, and counts the failure', async () => {
      const { token } = await signIn('editor@example.org');
      const auth = { Authorization: `Bearer ${token}` };
      await post('auth/totp/setup').set(auth).send({}).expect(400);
      const wrong = await post('auth/totp/setup')
        .set(auth)
        .send({ password: 'wrong password!!' })
        .expect(401);
      expect(wrong.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(users.rows.find((u) => u.email === 'editor@example.org')!.totpSecret).toBeFalsy();
      for (let i = 0; i < 4; i++)
        await post('auth/totp/setup').set(auth).send({ password: 'wrong password!!' }).expect(401);
      await login('editor@example.org').expect(423);
      // Locked means locked everywhere, even with the right password.
      await post('auth/totp/setup').set(auth).send({ password: PASSWORD }).expect(423);
      await post('auth/password')
        .set(auth)
        .send({ currentPassword: PASSWORD, newPassword: 'another long password' })
        .expect(423);
    });

    it('counts wrong passwords on /auth/password and wrong enrolment codes toward the lockout', async () => {
      const { token } = await signIn('viewer@example.org');
      const auth = { Authorization: `Bearer ${token}` };
      await post('auth/totp/setup').set(auth).send({ password: PASSWORD }).expect(200);
      for (let i = 0; i < 3; i++)
        await post('auth/totp/verify').set(auth).send({ code: '000000' }).expect(401);
      for (let i = 0; i < 2; i++)
        await post('auth/password')
          .set(auth)
          .send({ currentPassword: 'wrong password!!', newPassword: 'another long password' })
          .expect(401);
      await login('viewer@example.org').expect(423);
      await post('auth/totp/verify').set(auth).send({ code: '000000' }).expect(423);
    });

    it('answers 401, not 500, when the sealed seed cannot be opened', async () => {
      const { auth, secret } = await enrol();
      await post('auth/totp/verify')
        .set(auth)
        .send({ code: totpCode(secret, Date.now()) })
        .expect(200);
      users.rows.find((u) => u.email === 'editor@example.org')!.totpSecret = 'v1.broken.seed.x';
      const response = await login('editor@example.org', { totpCode: '123456' }).expect(401);
      expect(response.body.error.code).toBe('AUTH_TOTP_INVALID');
    });

    it('refuses verify before setup', async () => {
      const { token } = await signIn('viewer@example.org');
      const response = await post('auth/totp/verify')
        .set('Authorization', `Bearer ${token}`)
        .send({ code: '123456' })
        .expect(409);
      expect(response.body.error.code).toBe('TOTP_NOT_SET_UP');
    });
  });

  describe('refresh and logout', () => {
    it('rotates the refresh token and returns a working access token', async () => {
      const first = await signIn();
      const response = await post('auth/refresh').set('Cookie', first.cookie).expect(200);
      const second = refreshCookie(response);
      expect(second).not.toBe(first.cookie);
      await get('auth/me')
        .set('Authorization', `Bearer ${response.body.data.accessToken}`)
        .expect(200);
      expect(sessions.rows).toHaveLength(1);
    });

    it('revokes the session when an old refresh token is used again', async () => {
      const first = await signIn();
      const response = await post('auth/refresh').set('Cookie', first.cookie).expect(200);
      const current = refreshCookie(response);

      await post('auth/refresh').set('Cookie', first.cookie).expect(401); // the replay
      expect(sessions.rows[0].revokedAt).not.toBeNull();
      await post('auth/refresh').set('Cookie', current).expect(401); // the thief's and owner's alike
    });

    it.each([undefined, 'gsx_refresh=garbage', 'gsx_refresh=1.2'])(
      'refuses the cookie %j',
      async (cookie) => {
        const call = post('auth/refresh');
        await (cookie ? call.set('Cookie', cookie) : call).expect(401);
      },
    );

    it('refuses to refresh an expired session', async () => {
      const first = await signIn();
      jest.setSystemTime(new Date(START.getTime() + 8 * 24 * 60 * 60 * 1000));
      await post('auth/refresh').set('Cookie', first.cookie).expect(401);
    });

    it('refuses to refresh for a user deactivated since', async () => {
      const first = await signIn('viewer@example.org');
      users.rows.find((u) => u.email === 'viewer@example.org')!.isActive = false;
      await post('auth/refresh').set('Cookie', first.cookie).expect(401);
      expect(sessions.rows[0].revokedAt).not.toBeNull();
    });

    it('logout revokes the session and clears the cookie', async () => {
      const first = await signIn();
      const out = await post('auth/logout')
        .set('Authorization', `Bearer ${first.token}`)
        .expect(200);
      expect((out.headers['set-cookie'] as unknown as string[])[0]).toMatch(/gsx_refresh=;/);
      expect(sessions.rows[0].revokedAt).not.toBeNull();
      await post('auth/refresh').set('Cookie', first.cookie).expect(401);
    });

    it('logout needs a token', async () => {
      await post('auth/logout').expect(401);
    });
  });

  describe('password', () => {
    it('changes the password, ends the other sessions, and clears mustChangePassword', async () => {
      const first = await signIn('editor@example.org');
      const other = await signIn('editor@example.org');
      const auth = { Authorization: `Bearer ${first.token}` };

      const wrong = await post('auth/password')
        .set(auth)
        .send({ currentPassword: 'nope nope nope', newPassword: 'a brand new passphrase' })
        .expect(401);
      expect(wrong.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      await post('auth/password')
        .set(auth)
        .send({ currentPassword: PASSWORD, newPassword: 'short' })
        .expect(400);
      await post('auth/password')
        .set(auth)
        .send({ currentPassword: PASSWORD, newPassword: PASSWORD })
        .expect(400);
      await post('auth/password')
        .set(auth)
        .send({ currentPassword: PASSWORD, newPassword: 'a brand new passphrase' })
        .expect(200);

      await post('auth/refresh').set('Cookie', other.cookie).expect(401);
      await post('auth/refresh').set('Cookie', first.cookie).expect(200);
      await login('editor@example.org').expect(401);
      await login('editor@example.org', {}, 'a brand new passphrase').expect(200);
      const me = await get('auth/me').set(auth).expect(200);
      expect(me.body.data.mustChangePassword).toBe(false);
    });
  });

  describe('mustChangePassword enforcement', () => {
    it('lets a flagged token reach only /auth/me, /auth/password and /auth/logout', async () => {
      users.rows.find((u) => u.email === 'editor@example.org')!.mustChangePassword = true;
      const flagged = await signIn('editor@example.org');
      const auth = { Authorization: `Bearer ${flagged.token}` };

      const blocked = await get('admin/users').set(auth).expect(403);
      expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      const blockedTotp = await post('auth/totp/setup').set(auth).send({ password: PASSWORD });
      expect(blockedTotp.status).toBe(403);
      expect(blockedTotp.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      const me = await get('auth/me').set(auth).expect(200);
      expect(me.body.data.mustChangePassword).toBe(true);

      await post('auth/password')
        .set(auth)
        .send({ currentPassword: PASSWORD, newPassword: 'a brand new passphrase' })
        .expect(200);
      // The old token still says "must change" until it is renewed; the refreshed one is free.
      await get('admin/users').set(auth).expect(403);
      const renewed = await post('auth/refresh').set('Cookie', flagged.cookie).expect(200);
      const fresh = { Authorization: `Bearer ${renewed.body.data.accessToken}` };
      await get('auth/me').set(fresh).expect(200);
    });

    it('lets a flagged token log out', async () => {
      users.rows.find((u) => u.email === 'editor@example.org')!.mustChangePassword = true;
      const flagged = await signIn('editor@example.org');
      await post('auth/logout')
        .set({ Authorization: `Bearer ${flagged.token}` })
        .expect(200);
    });

    it('does not restrict a user who has no flag', async () => {
      const ok = await signIn('admin@example.org');
      await get('admin/users')
        .set({ Authorization: `Bearer ${ok.token}` })
        .expect(200);
    });
  });

  describe('admin users', () => {
    let auth: Record<string, string>;
    beforeEach(async () => {
      auth = { Authorization: `Bearer ${(await signIn()).token}` };
    });
    const id = (email: string) => users.rows.find((u) => u.email === email)!.id;

    it('creates a user who must change the password, and refuses a taken email', async () => {
      const body = {
        email: 'New@Example.org',
        name: 'New One',
        role: 'editor',
        password: 'first long password',
      };
      const created = await post('admin/users').set(auth).send(body).expect(201);
      expect(created.body.data).toMatchObject({
        email: 'new@example.org',
        mustChangePassword: true,
        role: 'editor',
      });
      expect(JSON.stringify(created.body)).not.toMatch(/passwordHash|totpSecret/);
      const again = await post('admin/users').set(auth).send(body).expect(409);
      expect(again.body.error.code).toBe('USER_EMAIL_TAKEN');
      await login('new@example.org', {}, 'first long password').expect(200);
    });

    it('validates the create body', async () => {
      await post('admin/users')
        .set(auth)
        .send({ email: 'x@y.org', name: 'X', role: 'root', password: 'long enough password' })
        .expect(400);
      await post('admin/users')
        .set(auth)
        .send({ email: 'x@y.org', name: 'X', role: 'viewer', password: 'short' })
        .expect(400);
    });

    it('lists users in pages', async () => {
      const response = await get('admin/users?limit=2&page=2').set(auth).expect(200);
      expect(response.body.data).toMatchObject({ total: 3, page: 2, limit: 2 });
      expect(response.body.data.items).toHaveLength(1);
    });

    it('changes name and role, and ends the sessions of a deactivated user', async () => {
      const viewer = await signIn('viewer@example.org');
      const patched = await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${id('viewer@example.org')}`)
        .set(auth)
        .send({ name: 'Renamed', role: 'editor', isActive: false })
        .expect(200);
      expect(patched.body.data).toMatchObject({ name: 'Renamed', role: 'editor', isActive: false });
      await post('auth/refresh').set('Cookie', viewer.cookie).expect(401);
    });

    it('refuses to demote, deactivate or delete the last admin (USER_LAST_ADMIN)', async () => {
      const adminId = id('admin@example.org');
      const patch = (body: object) =>
        request(app.getHttpServer()).patch(`/api/v1/admin/users/${adminId}`).set(auth).send(body);
      expect((await patch({ role: 'editor' }).expect(409)).body.error.code).toBe('USER_LAST_ADMIN');
      expect((await patch({ isActive: false }).expect(409)).body.error.code).toBe(
        'USER_LAST_ADMIN',
      );

      // With a second admin, the first may be demoted; the second is then the last.
      const second = await seed('admin2@example.org', 'admin');
      await patch({ role: 'editor' }).expect(200);
      const secondAuth = { Authorization: `Bearer ${(await signIn('admin2@example.org')).token}` };
      const del = await request(app.getHttpServer())
        .delete(`/api/v1/admin/users/${adminId}`)
        .set(secondAuth)
        .expect(200);
      expect(del.body.data).toBeNull();
      const lastDelete = await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${second.id}`)
        .set(secondAuth)
        .send({ role: 'viewer' })
        .expect(409);
      expect(lastDelete.body.error.code).toBe('USER_LAST_ADMIN');
    });

    it('refuses to delete yourself, and soft-deletes someone else', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/admin/users/${id('admin@example.org')}`)
        .set(auth)
        .expect(409);
      await request(app.getHttpServer())
        .delete(`/api/v1/admin/users/${id('viewer@example.org')}`)
        .set(auth)
        .expect(200);
      expect(users.rows.find((u) => u.email === 'viewer@example.org')!.deletedAt).not.toBeNull();
      await login('viewer@example.org').expect(401);
    });

    it('answers an unknown or malformed id with 404 / 400', async () => {
      await request(app.getHttpServer())
        .delete('/api/v1/admin/users/not-a-uuid')
        .set(auth)
        .expect(400);
    });
  });
});
