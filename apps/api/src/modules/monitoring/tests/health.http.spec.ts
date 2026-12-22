import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../../../core/api-core.module';
import { loadConfig } from '../../../core/config/app-config';
import { APP_CONFIG, ConfigModule } from '../../../core/config/config.module';
import { configureApp } from '../../../core/configure-app';
import { PrismaService } from '../../../core/database/prisma.service';
import { EventsModule } from '../../../core/events/events.module';
import { I18nModule } from '../../../core/i18n/i18n.module';
import { AuditModule } from '../../audit/audit.module';
import { AuditLogRepository } from '../../audit/repositories/audit-log.repository';
import { CitiesService } from '../../cities/services/cities.service';
import { IdentityModule } from '../../identity/identity.module';
import { SessionRepository } from '../../identity/repositories/session.repository';
import { UserCityRoleRepository } from '../../identity/repositories/user-city-role.repository';
import { UserRepository } from '../../identity/repositories/user.repository';
import { PasswordService } from '../../identity/services/password.service';
import {
  CITY_IDS,
  FakeAuditLogRepository,
  FakeCitiesService,
  FakeSessionRepository,
  FakeUserCityRoleRepository,
  FakeUserRepository,
} from '../../identity/tests/fakes';
import { MonitoringAdminModule } from '../monitoring-admin.module';
import { HealthAlertRepository } from '../repositories/health-alert.repository';
import { SnapshotRepository } from '../repositories/snapshot.repository';
import { NOTIFICATION_CHANNELS } from '../services/channels';
import { FakeAlerts, FakeChannel, FakeSnapshots, sourceState } from './fakes';

const PASSWORD = 'correct horse battery';
const MISSING = '99999999-9999-4999-8999-999999999999';

describe('health endpoints (Feature007 §§6, 9)', () => {
  let app: INestApplication;
  const alerts = new FakeAlerts();
  const snapshots = new FakeSnapshots();
  const channels: FakeChannel[] = [new FakeChannel('email'), new FakeChannel('telegram')];
  const ids: Record<'shared' | 'kanpur' | 'lucknow', string> = {
    shared: '',
    kanpur: '',
    lucknow: '',
  };

  beforeAll(async () => {
    Logger.overrideLogger(false);
    const users = new FakeUserRepository();
    const cityRoles = new FakeUserCityRoleRepository();
    const cities = Object.assign(new FakeCitiesService(), {
      list: async () => Object.keys(CITY_IDS).map((slug) => ({ slug, nameHi: slug, nameEn: slug })),
    });
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule,
        ApiCoreModule,
        EventsModule,
        I18nModule,
        IdentityModule,
        AuditModule,
        MonitoringAdminModule,
      ],
    })
      .overrideProvider(APP_CONFIG)
      .useValue(
        loadConfig(
          { DATABASE_URL: 'postgresql://u:p@localhost/x', NODE_ENV: 'test' },
          `${__dirname}/../../../../../..`,
        ),
      )
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(UserRepository)
      .useValue(users)
      .overrideProvider(SessionRepository)
      .useValue(new FakeSessionRepository())
      .overrideProvider(UserCityRoleRepository)
      .useValue(cityRoles)
      .overrideProvider(AuditLogRepository)
      .useValue(new FakeAuditLogRepository())
      .overrideProvider(CitiesService)
      .useValue(cities)
      .overrideProvider(HealthAlertRepository)
      .useValue(alerts)
      .overrideProvider(SnapshotRepository)
      .useValue(snapshots)
      .overrideProvider(NOTIFICATION_CHANNELS)
      .useValue(channels)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const passwords = moduleRef.get(PasswordService);
    for (const role of ['admin', 'editor', 'viewer'] as const) {
      const user = await users.create({
        email: `${role}@example.org`,
        name: role,
        role,
        passwordHash: await passwords.hash(PASSWORD),
        createdBy: null,
      });
      Object.assign(
        users.rows.find((row) => row.id === user.id)!,
        { mustChangePassword: false },
      );
      if (role !== 'admin') cityRoles.assigned.set(user.id, [CITY_IDS.kanpur]);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: `${role}@example.org`, password: PASSWORD });
      tokens[role] = `Bearer ${login.body.data.accessToken}`;
    }

    // Seed: one shared critical, one Kanpur warning, one Lucknow warning.
    const seed = async (
      name: keyof typeof ids,
      kind: 'source_tls' | 'source_failing',
      cityId: string | null,
    ) => {
      const created = await alerts.create({
        kind,
        sourceId: name,
        severity: kind === 'source_tls' ? 'critical' : 'warning',
        message: name,
        details: {},
        at: new Date('2026-12-22T05:00:00Z'),
      });
      ids[name] = created!.id;
      alerts.rows.at(-1)!.source = { key: name, name, cityId };
    };
    await seed('shared', 'source_tls', null);
    await seed('kanpur', 'source_failing', CITY_IDS.kanpur);
    await seed('lucknow', 'source_failing', CITY_IDS.lucknow);
    snapshots.sourceRows = [
      sourceState({ id: 'kanpur', key: 'kanpur', cityId: CITY_IDS.kanpur }),
      sourceState({ id: 'lucknow', key: 'lucknow', cityId: CITY_IDS.lucknow }),
    ];
    snapshots.depth = 7;
    snapshots.review = {
      fastOverdue: 2,
      oldOverdue: 1,
      oldestFastAt: new Date(Date.now() - 180 * 60_000),
    };
  });
  afterAll(() => app.close());

  type Who = 'admin' | 'editor' | 'viewer';
  const tokens = {} as Record<Who, string>;
  const base = '/api/v1/admin/health';
  const get = (path: string, who: Who = 'viewer') =>
    request(app.getHttpServer()).get(`${base}/${path}`).set('Authorization', tokens[who]);
  const post = (path: string, who: Who) =>
    request(app.getHttpServer()).post(`${base}/${path}`).set('Authorization', tokens[who]);

  it('needs a signed-in user', async () => {
    await request(app.getHttpServer()).get(`${base}/summary`).expect(401);
    await request(app.getHttpServer()).post(`${base}/test-notification`).expect(401);
  });

  it('counts the seeded data within the caller cities', async () => {
    const { body } = await get('summary').expect(200);
    expect(body.success).toBe(true);
    expect(body.data.alerts).toEqual({
      open: 2,
      acknowledged: 0,
      resolved: 0,
      critical: 1,
      warning: 1,
    });
    expect(body.data.sources.map((s: { key: string }) => s.key)).toEqual(['kanpur']);
    expect(body.data.queueDepth).toBe(7);
    expect(body.data.review).toMatchObject({ fastOverdue: 2, oldOverdue: 1 });
    expect(body.data.review.fastWaitMinutes).toBeGreaterThanOrEqual(180);
    expect(body.data.cities.map((c: { id: string }) => c.id)).toEqual([CITY_IDS.kanpur]);

    const admin = await get('summary', 'admin').expect(200);
    expect(admin.body.data.alerts.open).toBe(3);
    expect(admin.body.data.cities).toHaveLength(2);
  });

  it('refuses a city that is not the caller’s', async () => {
    await get(`summary?city=${CITY_IDS.lucknow}`).expect(403);
    await get(`alerts?city=${CITY_IDS.lucknow}`).expect(403);
  });

  it('lists and filters alerts', async () => {
    const all = await get('alerts').expect(200);
    expect(all.body.data.total).toBe(2);
    const tls = await get('alerts?kind=source_tls&status=open').expect(200);
    expect(tls.body.data.items.map((a: { sourceKey: string }) => a.sourceKey)).toEqual(['shared']);
    const one = await get('alerts?source=kanpur').expect(200);
    expect(one.body.data.total).toBe(1);
    await get('alerts?status=nope').expect(400);
  });

  it('lets an editor acknowledge an alert of their city, once', async () => {
    await post(`alerts/${ids.kanpur}/ack`, 'viewer').expect(403);
    await post(`alerts/${ids.lucknow}/ack`, 'editor').expect(403);
    await post(`alerts/${MISSING}/ack`, 'editor').expect(404);
    const first = await post(`alerts/${ids.kanpur}/ack`, 'editor').expect(200);
    expect(first.body.data.status).toBe('acknowledged');
    const again = await post(`alerts/${ids.kanpur}/ack`, 'admin').expect(200);
    expect(again.body.data.acknowledgedAt).toBe(first.body.data.acknowledgedAt);
  });

  it('refuses to acknowledge a resolved alert', async () => {
    alerts.rows.find((r) => r.id === ids.shared)!.status = 'resolved';
    const { body } = await post(`alerts/${ids.shared}/ack`, 'editor').expect(409);
    expect(body.error.code).toBe('ALERT_RESOLVED');
  });

  it('sends a test message to email and Telegram, for an admin only', async () => {
    await post('test-notification', 'editor').expect(403);
    const { body } = await post('test-notification', 'admin').expect(200);
    expect(body.data.channels).toEqual([
      { channel: 'email', ok: true },
      { channel: 'telegram', ok: true },
    ]);
    expect(channels.map((c) => c.sent.length)).toEqual([1, 1]);
  });

  it('says so when no channel is configured', async () => {
    const saved = channels.splice(0);
    const { body } = await post('test-notification', 'admin').expect(409);
    expect(body.error.code).toBe('NOTIFICATIONS_NOT_CONFIGURED');
    channels.push(...saved);
  });
});
