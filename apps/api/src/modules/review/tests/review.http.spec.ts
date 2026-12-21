import { Logger, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../../../core/api-core.module';
import { loadConfig } from '../../../core/config/app-config';
import { APP_CONFIG, ConfigModule } from '../../../core/config/config.module';
import { configureApp } from '../../../core/configure-app';
import { PrismaService } from '../../../core/database/prisma.service';
import { EventsModule } from '../../../core/events/events.module';
import { StorageService } from '../../../core/storage/storage.service';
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
import { ReviewRepository } from '../repositories/review.repository';
import { ReviewModule } from '../review.module';
import { DOC_ID, FakeReview, reviewRecord } from './fakes';

const PASSWORD = 'correct horse battery';
const KANPUR = '33333333-3333-4333-8333-333333333333';
const LUCKNOW = '44444444-4444-4444-8444-444444444444';
const NATIONAL = '55555555-5555-4555-8555-555555555555';

describe('review queue and screen endpoints (Feature005 §§5, 8)', () => {
  let app: INestApplication;
  let users: FakeUserRepository;
  let cityRoles: FakeUserCityRoleRepository;
  let audit: FakeAuditLogRepository;
  let passwords: PasswordService;
  const review = new FakeReview();

  beforeAll(async () => {
    Logger.overrideLogger(false);
    users = new FakeUserRepository();
    cityRoles = new FakeUserCityRoleRepository();
    audit = new FakeAuditLogRepository();
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, ApiCoreModule, EventsModule, IdentityModule, ReviewModule],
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
      .useValue(new FakeSessionRepository())
      .overrideProvider(UserCityRoleRepository)
      .useValue(cityRoles)
      .overrideProvider(AuditLogRepository)
      .useValue(audit)
      .overrideProvider(CitiesService)
      .useValue(new FakeCitiesService())
      .overrideProvider(ReviewRepository)
      .useValue(review)
      .overrideProvider(StorageService)
      .useValue({ signedUrl: async (key: string) => `https://files.test/${key}` })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    passwords = moduleRef.get(PasswordService);
  });
  afterAll(() => app.close());

  type Who = 'admin' | 'editor' | 'second' | 'viewer';
  const tokens = {} as Record<Who, string>;
  const http = () => request(app.getHttpServer());
  const base = '/api/v1/admin/review';
  const get = (path: string, who: Who = 'editor') =>
    http().get(`${base}/${path}`).set('Authorization', tokens[who]);
  const post = (path: string, who: Who = 'editor') =>
    http().post(`${base}/${path}`).set('Authorization', tokens[who]);
  const patch = (path: string, who: Who = 'editor') =>
    http().patch(`${base}/${path}`).set('Authorization', tokens[who]);
  /** The revision a freshly loaded screen holds. */
  const now = (at = 0) => review.records[at]!.updatedAt.toISOString();
  const EDIT = { value: '2027-01-31', documentId: DOC_ID, pageNumber: 2, quote: 'अंतिम तिथि' };

  beforeEach(async () => {
    users.rows = [];
    cityRoles.assigned.clear();
    audit.rows = [];
    review.records = [
      reviewRecord({ id: KANPUR, cityId: CITY_IDS.kanpur }),
      reviewRecord({ id: LUCKNOW, cityId: CITY_IDS.lucknow }),
      reviewRecord({ id: NATIONAL, scope: 'national' }),
    ];
    for (const who of ['admin', 'editor', 'second', 'viewer'] as const) {
      const user = await users.create({
        email: `${who}@example.org`,
        name: who,
        role: who === 'second' ? 'editor' : who,
        passwordHash: await passwords.hash(PASSWORD),
        createdBy: null,
      });
      user.mustChangePassword = false;
      cityRoles.assigned.set(user.id, [CITY_IDS.kanpur]);
      review.names.set(user.id, who);
      const response = await http()
        .post('/api/v1/auth/login')
        .send({ email: `${who}@example.org`, password: PASSWORD })
        .expect(200);
      tokens[who] = `Bearer ${response.body.data.accessToken as string}`;
    }
  });

  it('refuses viewers and anonymous callers on every route', async () => {
    await get('queue', 'viewer').expect(403);
    await post(`records/${KANPUR}/open`, 'viewer').expect(403);
    await patch(`records/${KANPUR}/fields/lastDate`, 'viewer')
      .send({ ...EDIT, revision: now() })
      .expect(403);
    await post(`records/${KANPUR}/fields/lastDate/verify`, 'viewer')
      .send({ verified: true, revision: now() })
      .expect(403);
    await http().get(`${base}/queue`).expect(401);
  });

  it('passes the caller cities and filters to the queue', async () => {
    const response = await get(
      'queue?contentType=benefit&hasPersonalDataRisk=false&mine=true&area=x&page=2&limit=5',
    ).expect(200);
    expect(response.body.data).toMatchObject({ page: 2, limit: 5 });
    expect(review.lastFilter).toMatchObject({
      visibleCityIds: [CITY_IDS.kanpur],
      contentType: 'benefit',
      hasPersonalDataRisk: false,
      area: 'x',
      skip: 5,
      take: 5,
    });
    expect(review.lastFilter!.lockedBy).toBeDefined();
    await get('queue', 'admin').expect(200);
    expect(review.lastFilter!.visibleCityIds).toBeNull();
    const forbidden = await get(`queue?cityId=${CITY_IDS.lucknow}`).expect(403);
    expect(forbidden.body.error.code).toBe('CITY_FORBIDDEN');
    await get('queue?hasPersonalDataRisk=maybe').expect(400);
  });

  it("keeps another city's record closed and national records open", async () => {
    const response = await post(`records/${LUCKNOW}/open`).expect(403);
    expect(response.body.error.code).toBe('CITY_FORBIDDEN');
    await patch(`records/${LUCKNOW}/fields/lastDate`)
      .send({ ...EDIT, revision: now() })
      .expect(403);
    await post(`records/${LUCKNOW}/fields/lastDate/verify`)
      .send({ verified: true, revision: now() })
      .expect(403);
    await post(`records/${NATIONAL}/open`).expect(200);
    await post(`records/${LUCKNOW}/open`, 'admin').expect(200);
  });

  it('opens a record: in_review, locked to the caller, with fields and page images', async () => {
    const response = await post(`records/${KANPUR}/open`).expect(200);
    const data = response.body.data;
    expect(data).toMatchObject({ lifecycle: 'in_review', lock: { mine: true, name: 'editor' } });
    expect(data.fields.map((f: { name: string }) => f.name)).toContain('lastDate');
    expect(data.documents[0].pages).toHaveLength(2);
    expect(audit.rows.map((r) => r.action)).toEqual(['review.record.open']);
  });

  it('gives the second editor RECORD_LOCKED until the lock expires', async () => {
    await post(`records/${KANPUR}/open`).expect(200);
    for (const attempt of [
      post(`records/${KANPUR}/open`, 'second'),
      patch(`records/${KANPUR}/fields/lastDate`, 'second').send({ ...EDIT, revision: now() }),
      post(`records/${KANPUR}/fields/lastDate/verify`, 'second').send({
        verified: true,
        revision: now(),
      }),
    ]) {
      const response = await attempt.expect(409);
      expect(response.body.error).toMatchObject({
        code: 'RECORD_LOCKED',
        details: { lockedBy: 'editor' },
      });
    }
    review.records[0]!.lockedUntil = new Date(Date.now() - 1000);
    await post(`records/${KANPUR}/open`, 'second').expect(200);
  });

  it.each(['documentId', 'pageNumber', 'quote'] as const)(
    'refuses an edit without %s with EVIDENCE_REQUIRED',
    async (key) => {
      const response = await patch(`records/${KANPUR}/fields/lastDate`)
        .send({ ...EDIT, revision: now(), [key]: undefined })
        .expect(400);
      expect(response.body.error.code).toBe('EVIDENCE_REQUIRED');
      expect(review.records[0]!.version).toBe(1);
    },
  );

  it('refuses evidence from outside the record', async () => {
    for (const body of [
      { ...EDIT, pageNumber: 3 },
      { ...EDIT, documentId: '99999999-9999-4999-8999-999999999999' },
    ]) {
      const response = await patch(`records/${KANPUR}/fields/lastDate`)
        .send({ ...body, revision: now() })
        .expect(400);
      expect(response.body.error.code).toBe('EVIDENCE_REQUIRED');
    }
  });

  it('refuses a bad value, personal data and an unknown field', async () => {
    const bad = await patch(`records/${KANPUR}/fields/lastDate`)
      .send({ ...EDIT, revision: now(), value: '31 January' })
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    const personal = await patch(`records/${KANPUR}/fields/titleHi`)
      .send({ ...EDIT, revision: now(), value: 'संपर्क 9876543210' })
      .expect(400);
    expect(personal.body.error.code).toBe('PERSONAL_DATA_NOT_ALLOWED');
    await patch(`records/${KANPUR}/fields/newValue`)
      .send({ ...EDIT, revision: now() })
      .expect(404);
    expect(review.records[0]!.version).toBe(1);
  });

  it('saves an edit as editor evidence, moves the version and drops the certificate', async () => {
    const response = await patch(`records/${KANPUR}/fields/lastDate`)
      .send({ ...EDIT, revision: now() })
      .expect(200);
    const data = response.body.data;
    expect(data).toMatchObject({ version: 2, piiChecked: false });
    const field = data.fields.find((f: { name: string }) => f.name === 'lastDate');
    expect(field).toMatchObject({
      value: '2027-01-31',
      evidence: { extractedBy: 'editor', verified: false, pageNumber: 2 },
    });
    expect(audit.rows[0]).toMatchObject({
      action: 'review.field.edit',
      after: { field: 'lastDate', value: '2027-01-31' },
    });
  });

  it('writes a title edit to the record as well', async () => {
    await patch(`records/${KANPUR}/fields/titleHi`)
      .send({ ...EDIT, revision: now(), value: 'नया शीर्षक' })
      .expect(200);
    expect(review.records[0]!.titleHi).toBe('नया शीर्षक');
  });

  it('marks a field verified and unverified without moving the version', async () => {
    const on = await post(`records/${KANPUR}/fields/lastDate/verify`)
      .send({ verified: true, revision: now() })
      .expect(200);
    const read = (body: { data: { fields: { name: string; evidence: unknown }[] } }) =>
      body.data.fields.find((f) => f.name === 'lastDate')!.evidence;
    expect(read(on.body)).toMatchObject({ verified: true });
    expect(on.body.data).toMatchObject({ version: 1, piiChecked: true });
    const off = await post(`records/${KANPUR}/fields/lastDate/verify`)
      .send({ verified: false, revision: now() })
      .expect(200);
    expect(read(off.body)).toMatchObject({ verified: false });
    const none = await post(`records/${KANPUR}/fields/summaryHi/verify`)
      .send({ verified: true, revision: now() })
      .expect(400);
    expect(none.body.error.code).toBe('EVIDENCE_REQUIRED');
  });

  it('refuses a change made on a screen the record has moved past', async () => {
    const opened = await post(`records/${KANPUR}/open`).expect(200);
    const revision = opened.body.data.revision as string;
    // A merge or the personal-data check writes the record.
    review.records[0]!.updatedAt = new Date(Date.parse(revision) + 1000);
    for (const attempt of [
      post(`records/${KANPUR}/fields/lastDate/verify`).send({ verified: true, revision }),
      patch(`records/${KANPUR}/fields/lastDate`).send({ ...EDIT, revision }),
    ]) {
      const response = await attempt.expect(409);
      expect(response.body.error.code).toBe('RECORD_CHANGED');
    }
    expect(review.records[0]!.evidence[0]).toMatchObject({ verified: false, value: '2027-01-15' });
    await post(`records/${KANPUR}/fields/lastDate/verify`).send({ verified: true }).expect(400);
  });

  it('refuses a record that is past review', async () => {
    review.records[0]!.lifecycle = 'published';
    const response = await post(`records/${KANPUR}/open`).expect(409);
    expect(response.body.error.code).toBe('RECORD_INVALID_TRANSITION');
    await patch(`records/${KANPUR}/fields/lastDate`)
      .send({ ...EDIT, revision: now() })
      .expect(409);
  });
});
