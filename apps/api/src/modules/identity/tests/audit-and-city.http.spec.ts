import { Controller, Get, INestApplication, Logger, Param, Post, Query } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../../../core/api-core.module';
import { CityScoped } from '../../../core/auth/city-scope';
import { Roles } from '../../../core/auth/roles.decorator';
import { loadConfig } from '../../../core/config/app-config';
import { APP_CONFIG, ConfigModule } from '../../../core/config/config.module';
import { configureApp } from '../../../core/configure-app';
import { PrismaService } from '../../../core/database/prisma.service';
import { AppException } from '../../../core/exceptions/app.exception';
import { EventsModule } from '../../../core/events/events.module';
import { AuditLogRepository } from '../../audit/repositories/audit-log.repository';
import { CitiesService } from '../../cities/services/cities.service';
import { IdentityModule } from '../identity.module';
import { SessionRepository } from '../repositories/session.repository';
import { UserCityRoleRepository } from '../repositories/user-city-role.repository';
import { UserRepository } from '../repositories/user.repository';
import { PasswordService } from '../services/password.service';
import {
  CITY_IDS,
  FakeAuditLogRepository,
  FakeCitiesService,
  FakeSessionRepository,
  FakeUserCityRoleRepository,
  FakeUserRepository,
} from './fakes';

const PASSWORD = 'correct horse battery';

/** Stands in for the records, sources and alerts routes that arrive in later features. */
@Controller('records-probe')
class RecordsProbeController {
  @Get('by-param/:cityId')
  @CityScoped('params', 'cityId')
  byParam(@Param('cityId') cityId: string) {
    return { cityId };
  }

  @Get('by-query')
  @CityScoped('query', 'cityId')
  byQuery(@Query('cityId') cityId?: string) {
    return { cityId: cityId ?? null };
  }
}

/** An admin mutation that has no `@Audited` and no capture: the interceptor must still record it. */
@Roles('admin')
@Controller('admin/probe')
class AdminProbeController {
  @Post('run')
  run() {
    return { ok: true };
  }

  @Post('fail')
  fail() {
    throw new AppException('PROBE_FAILED', 'nope', 409);
  }

  @Get('read')
  read() {
    return { ok: true };
  }
}

const sessions = new FakeSessionRepository();

describe('audit log and city-scoped access', () => {
  let app: INestApplication;
  let users: FakeUserRepository;
  let cityRoles: FakeUserCityRoleRepository;
  let audit: FakeAuditLogRepository;
  let passwords: PasswordService;

  beforeAll(async () => {
    Logger.overrideLogger(false);
    users = new FakeUserRepository();
    cityRoles = new FakeUserCityRoleRepository();
    audit = new FakeAuditLogRepository();
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, ApiCoreModule, EventsModule, IdentityModule],
      controllers: [RecordsProbeController, AdminProbeController],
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
      .useValue(cityRoles)
      .overrideProvider(AuditLogRepository)
      .useValue(audit)
      .overrideProvider(CitiesService)
      .useValue(new FakeCitiesService())
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    passwords = moduleRef.get(PasswordService);
  });
  afterAll(() => app.close());

  let ids: Record<string, string>;
  beforeEach(async () => {
    users.rows = [];
    cityRoles.assigned.clear();
    audit.rows = [];
    ids = {};
    for (const role of ['admin', 'editor', 'viewer'] as const) {
      const user = await users.create({
        email: `${role}@example.org`,
        name: role,
        role,
        passwordHash: await passwords.hash(PASSWORD),
        createdBy: null,
      });
      user.mustChangePassword = false; // past the first login
      ids[role] = user.id;
    }
    cityRoles.assigned.set(ids.editor, [CITY_IDS.kanpur]);
    cityRoles.assigned.set(ids.viewer, [CITY_IDS.kanpur]);
  });

  const api = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`);

  async function tokenFor(role: 'admin' | 'editor' | 'viewer') {
    const response = await api('post', 'auth/login')
      .send({ email: `${role}@example.org`, password: PASSWORD })
      .expect(200);
    return `Bearer ${response.body.data.accessToken as string}`;
  }

  describe('audit log', () => {
    it('writes exactly one row for a created user, with actor, action, entity and requestId', async () => {
      const auth = await tokenFor('admin');
      audit.rows = []; // the login itself is not an admin mutation
      const response = await api('post', 'admin/users')
        .set('Authorization', auth)
        .send({ email: 'new@example.org', name: 'New', role: 'editor', password: PASSWORD })
        .expect(201);

      expect(audit.rows).toHaveLength(1);
      const [row] = audit.rows;
      expect(row).toMatchObject({
        actorId: ids.admin,
        action: 'identity.user.create',
        entityType: 'User',
        entityId: response.body.data.id,
        before: null,
        requestId: response.body.meta.requestId,
      });
      expect(row.after).toMatchObject({ email: 'new@example.org', role: 'editor' });
    });

    it('never stores a password, hash or TOTP secret in a snapshot', async () => {
      const auth = await tokenFor('admin');
      await api('post', 'admin/users')
        .set('Authorization', auth)
        .send({ email: 'new@example.org', name: 'New', role: 'editor', password: PASSWORD })
        .expect(201);
      const stored = JSON.stringify(audit.rows);
      expect(stored).not.toContain(PASSWORD);
      expect(stored).not.toMatch(/passwordHash|totpSecret|argon2/);
    });

    it('records before and after for an update', async () => {
      const auth = await tokenFor('admin');
      await api('patch', `admin/users/${ids.viewer}`)
        .set('Authorization', auth)
        .send({ role: 'editor', name: 'Renamed' })
        .expect(200);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({
        action: 'identity.user.update',
        entityId: ids.viewer,
        before: { role: 'viewer', name: 'viewer' },
        after: { role: 'editor', name: 'Renamed' },
      });
    });

    it('revokes the sessions of a user whose role changes', async () => {
      const auth = await tokenFor('admin');
      const session = await sessions.create({
        userId: ids.viewer,
        refreshTokenHash: 'h',
        expiresAt: new Date(Date.now() + 60_000),
      } as never);
      await api('patch', `admin/users/${ids.viewer}`)
        .set('Authorization', auth)
        .send({ role: 'editor' })
        .expect(200);
      expect((await sessions.findById(session.id))?.revokedAt).toBeInstanceOf(Date);
    });

    it('records a delete with the user as it was and no after', async () => {
      const auth = await tokenFor('admin');
      await api('delete', `admin/users/${ids.viewer}`).set('Authorization', auth).expect(200);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({
        action: 'identity.user.delete',
        entityId: ids.viewer,
        before: { email: 'viewer@example.org' },
        after: null,
      });
    });

    it('records the city change with the cities before and after', async () => {
      const auth = await tokenFor('admin');
      await api('put', `admin/users/${ids.editor}/cities`)
        .set('Authorization', auth)
        .send({ citySlugs: ['lucknow'] })
        .expect(200);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({
        action: 'identity.user.setCities',
        entityId: ids.editor,
        before: { citySlugs: ['kanpur'] },
        after: { citySlugs: ['lucknow'] },
      });
    });

    it('writes no row for a mutation that fails', async () => {
      const auth = await tokenFor('admin');
      await api('delete', `admin/users/${ids.admin}`).set('Authorization', auth).expect(409);
      await api('patch', `admin/users/${ids.viewer}`)
        .set('Authorization', auth)
        .send({ role: 'owner' })
        .expect(400);
      await api('post', 'admin/probe/fail').set('Authorization', auth).expect(409);
      expect(audit.rows).toHaveLength(0);
    });

    it('writes no row for a read, or for a mutation outside /admin', async () => {
      const auth = await tokenFor('admin');
      await api('get', 'admin/users').set('Authorization', auth).expect(200);
      await api('get', 'admin/probe/read').set('Authorization', auth).expect(200);
      await api('post', 'auth/password')
        .set('Authorization', auth)
        .send({ currentPassword: PASSWORD, newPassword: 'another long passphrase' })
        .expect(200);
      expect(audit.rows).toHaveLength(0);
    });

    it.each(['/api/v1/ADMIN/probe/run', '/api/V1/Admin/probe/run'])(
      'records a mutation sent to the differently-cased URL %s',
      async (url) => {
        const auth = await tokenFor('admin');
        await request(app.getHttpServer()).post(url).set('Authorization', auth).expect(201);
        expect(audit.rows).toHaveLength(1);
      },
    );

    it('still records an admin mutation that names no action, under a derived one', async () => {
      const auth = await tokenFor('admin');
      await api('post', 'admin/probe/run').set('Authorization', auth).expect(201);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({
        actorId: ids.admin,
        action: 'admin.adminprobe.run',
        entityType: 'adminprobe',
      });
    });

    it('does not fail a request whose change was made when the audit write fails', async () => {
      const auth = await tokenFor('admin');
      const create = jest.spyOn(audit, 'create').mockRejectedValueOnce(new Error('db down'));
      try {
        await api('post', 'admin/probe/run').set('Authorization', auth).expect(201);
      } finally {
        create.mockRestore();
      }
      expect(audit.rows).toHaveLength(0);
    });

    it('is closed to everyone but admins', async () => {
      await api('get', 'admin/audit').expect(401);
      await api('get', 'admin/audit')
        .set('Authorization', await tokenFor('editor'))
        .expect(403);
    });

    it('lists newest first and filters by entity, actor and date', async () => {
      const auth = await tokenFor('admin');
      await api('patch', `admin/users/${ids.viewer}`)
        .set('Authorization', auth)
        .send({ name: 'A' })
        .expect(200);
      await api('patch', `admin/users/${ids.editor}`)
        .set('Authorization', auth)
        .send({ name: 'B' })
        .expect(200);

      const all = await api('get', 'admin/audit').set('Authorization', auth).expect(200);
      expect(all.body.data.total).toBe(2);
      expect(all.body.data.items.map((e: { entityId: string }) => e.entityId)).toEqual([
        ids.editor,
        ids.viewer,
      ]);

      const byEntity = await api('get', `admin/audit?entityType=User&entityId=${ids.viewer}`)
        .set('Authorization', auth)
        .expect(200);
      expect(byEntity.body.data.total).toBe(1);

      const byActor = await api('get', `admin/audit?actorId=${ids.admin}&limit=1&page=2`)
        .set('Authorization', auth)
        .expect(200);
      expect(byActor.body.data).toMatchObject({ total: 2, page: 2, limit: 1 });

      const future = await api('get', 'admin/audit?from=2999-01-01T00:00:00Z')
        .set('Authorization', auth)
        .expect(200);
      expect(future.body.data.total).toBe(0);
    });

    it('rejects a malformed filter', async () => {
      const auth = await tokenFor('admin');
      await api('get', 'admin/audit?actorId=nope').set('Authorization', auth).expect(400);
      await api('get', 'admin/audit?from=yesterday').set('Authorization', auth).expect(400);
    });
  });

  describe('city-scoped access', () => {
    it.each(['editor', 'viewer'] as const)(
      'gives a Kanpur-only %s 403 CITY_FORBIDDEN on another city (param)',
      async (role) => {
        const auth = await tokenFor(role);
        const denied = await api('get', `records-probe/by-param/${CITY_IDS.lucknow}`)
          .set('Authorization', auth)
          .expect(403);
        expect(denied.body.error.code).toBe('CITY_FORBIDDEN');
        await api('get', `records-probe/by-param/${CITY_IDS.kanpur}`)
          .set('Authorization', auth)
          .expect(200);
      },
    );

    it('checks the query string too', async () => {
      const auth = await tokenFor('editor');
      const denied = await api('get', `records-probe/by-query?cityId=${CITY_IDS.lucknow}`)
        .set('Authorization', auth)
        .expect(403);
      expect(denied.body.error.code).toBe('CITY_FORBIDDEN');
      await api('get', `records-probe/by-query?cityId=${CITY_IDS.kanpur}`)
        .set('Authorization', auth)
        .expect(200);
    });

    it('treats an unknown city id as forbidden for an editor', async () => {
      const auth = await tokenFor('editor');
      await api('get', 'records-probe/by-param/not-a-city').set('Authorization', auth).expect(403);
    });

    it('lets an admin work on every city', async () => {
      const auth = await tokenFor('admin');
      await api('get', `records-probe/by-param/${CITY_IDS.lucknow}`)
        .set('Authorization', auth)
        .expect(200);
    });

    it('lets a request that names no city through (state and national items)', async () => {
      const auth = await tokenFor('editor');
      await api('get', 'records-probe/by-query').set('Authorization', auth).expect(200);
    });

    it('refuses a route with no sign-in before looking at the city', async () => {
      await api('get', `records-probe/by-param/${CITY_IDS.kanpur}`).expect(401);
    });

    it('applies a change of assignment at once, with the old access token', async () => {
      const auth = await tokenFor('editor');
      await api('get', `records-probe/by-param/${CITY_IDS.kanpur}`)
        .set('Authorization', auth)
        .expect(200);
      cityRoles.assigned.set(ids.editor, [CITY_IDS.lucknow]);
      await api('get', `records-probe/by-param/${CITY_IDS.kanpur}`)
        .set('Authorization', auth)
        .expect(403);
      await api('get', `records-probe/by-param/${CITY_IDS.lucknow}`)
        .set('Authorization', auth)
        .expect(200);
    });
  });

  describe('PUT /admin/users/:id/cities', () => {
    const put = (id: string, body: unknown, auth: string) =>
      api('put', `admin/users/${id}/cities`)
        .set('Authorization', auth)
        .send(body as object);

    it('replaces the set, ignores duplicates and returns the result', async () => {
      const auth = await tokenFor('admin');
      const response = await put(
        ids.editor,
        { citySlugs: ['lucknow', 'kanpur', 'kanpur'] },
        auth,
      ).expect(200);
      expect(response.body.data).toEqual({ userId: ids.editor, citySlugs: ['kanpur', 'lucknow'] });
      expect(cityRoles.assigned.get(ids.editor)).toEqual([CITY_IDS.kanpur, CITY_IDS.lucknow]);
    });

    it('can clear every city', async () => {
      const auth = await tokenFor('admin');
      await put(ids.editor, { citySlugs: [] }, auth).expect(200);
      expect(cityRoles.assigned.get(ids.editor)).toEqual([]);
    });

    it('refuses an unknown city with 404 and changes nothing', async () => {
      const auth = await tokenFor('admin');
      const response = await put(ids.editor, { citySlugs: ['kanpur', 'atlantis'] }, auth).expect(
        404,
      );
      expect(response.body.error.details).toEqual({ citySlugs: ['atlantis'] });
      expect(cityRoles.assigned.get(ids.editor)).toEqual([CITY_IDS.kanpur]);
    });

    it('refuses an admin target with USER_CITIES_NOT_APPLICABLE', async () => {
      const auth = await tokenFor('admin');
      const response = await put(ids.admin, { citySlugs: ['kanpur'] }, auth).expect(409);
      expect(response.body.error.code).toBe('USER_CITIES_NOT_APPLICABLE');
    });

    it('refuses an unknown user with 404', async () => {
      const auth = await tokenFor('admin');
      await put('99999999-9999-4999-8999-999999999999', { citySlugs: [] }, auth).expect(404);
    });

    it.each([{}, { citySlugs: 'kanpur' }, { citySlugs: ['Kan pur'] }, { citySlugs: [1] }])(
      'rejects the body %j',
      async (body) => {
        const auth = await tokenFor('admin');
        await put(ids.editor, body, auth).expect(400);
      },
    );

    it('is for admins only', async () => {
      await put(ids.viewer, { citySlugs: [] }, await tokenFor('editor')).expect(403);
    });
  });
});
