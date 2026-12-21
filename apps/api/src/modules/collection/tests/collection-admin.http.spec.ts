import { randomUUID } from 'node:crypto';
import { Global, INestApplication, Logger, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../../../core/api-core.module';
import { loadConfig } from '../../../core/config/app-config';
import { APP_CONFIG, ConfigModule } from '../../../core/config/config.module';
import { configureApp } from '../../../core/configure-app';
import { PrismaService } from '../../../core/database/prisma.service';
import { EventsModule } from '../../../core/events/events.module';
import { QueueService } from '../../../core/queue/queue.service';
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
import { CollectionAdminModule } from '../collection-admin.module';
import { DocumentRepository } from '../repositories/document.repository';
import { FetchRunRepository } from '../repositories/fetch-run.repository';
import { SourceRepository } from '../repositories/source.repository';
import { SourcesService } from '../services/sources.service';
import { sourceRow } from './collection-fakes';
import type { Document, FetchRun, Source } from '../../../core/database/generated/client';

const PASSWORD = 'correct horse battery';

class FakeSources {
  rows: Source[] = [];
  async findByKey(key: string) {
    return this.rows.find((r) => r.key === key) ?? null;
  }
  async findById(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async listForAdmin(query: { cityIds: string[] | null; cityId?: string; status?: string }) {
    const items = this.rows.filter(
      (r) =>
        (!query.cityIds || r.cityId === null || query.cityIds.includes(r.cityId)) &&
        (!query.cityId || r.cityId === query.cityId) &&
        (!query.status || r.status === query.status),
    );
    return { items, total: items.length, page: 1, limit: 20 };
  }
  async updateByAdmin(
    id: string,
    changes: { status?: 'active' | 'paused'; notes?: string | null },
    updatedBy: string,
  ) {
    const row = this.rows.find((r) => r.id === id)!;
    Object.assign(row, changes, { updatedBy });
    if (changes.status === 'active') row.consecutiveFailures = 0;
    return { ...row };
  }
}

class FakeRuns {
  rows: FetchRun[] = [];
  async pageForSource(sourceId: string, page = 1, limit = 20) {
    const all = this.rows.filter((r) => r.sourceId === sourceId);
    return { items: all.slice((page - 1) * limit, page * limit), total: all.length, page, limit };
  }
  async latestForSource(sourceId: string) {
    return this.rows.filter((r) => r.sourceId === sourceId).at(-1) ?? null;
  }
}

class FakeDocuments {
  rows: Document[] = [];
  async findById(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
}

const queued: { name: string; data: object; key: string }[] = [];
const fakeQueue = {
  enqueue: async (job: { name: string; idempotencyKey(d: never): string }, data: object) => {
    const key = job.idempotencyKey(data as never);
    if (queued.some((q) => q.key === key)) return null;
    queued.push({ name: job.name, data, key });
    return randomUUID();
  },
};

@Global()
@Module({ providers: [{ provide: QueueService, useValue: fakeQueue }], exports: [QueueService] })
class FakeQueueModule {}

const storage = {
  signedUrl: async (key: string, seconds: number) => `https://files.test/${key}?s=${seconds}`,
};

describe('collection admin endpoints (Feature003 §8)', () => {
  let app: INestApplication;
  let users: FakeUserRepository;
  let cityRoles: FakeUserCityRoleRepository;
  let audit: FakeAuditLogRepository;
  let passwords: PasswordService;
  const sources = new FakeSources();
  const runs = new FakeRuns();
  const documents = new FakeDocuments();
  const sessions = new FakeSessionRepository();

  beforeAll(async () => {
    Logger.overrideLogger(false);
    users = new FakeUserRepository();
    cityRoles = new FakeUserCityRoleRepository();
    audit = new FakeAuditLogRepository();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule,
        ApiCoreModule,
        EventsModule,
        FakeQueueModule,
        IdentityModule,
        CollectionAdminModule,
      ],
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
      .overrideProvider(SourcesService)
      .useValue({})
      .overrideProvider(SourceRepository)
      .useValue(sources)
      .overrideProvider(FetchRunRepository)
      .useValue(runs)
      .overrideProvider(DocumentRepository)
      .useValue(documents)
      .overrideProvider(StorageService)
      .useValue(storage)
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
    queued.length = 0;
    ids = {};
    for (const role of ['admin', 'editor', 'viewer'] as const) {
      const user = await users.create({
        email: `${role}@example.org`,
        name: role,
        role,
        passwordHash: await passwords.hash(PASSWORD),
        createdBy: null,
      });
      user.mustChangePassword = false;
      ids[role] = user.id;
    }
    cityRoles.assigned.set(ids.editor, [CITY_IDS.kanpur]);
    cityRoles.assigned.set(ids.viewer, [CITY_IDS.kanpur]);
    sources.rows = [
      sourceRow({
        id: 's-kanpur',
        key: 'kanpur_notices',
        cityId: CITY_IDS.kanpur,
        schedule: '0 9 * * *',
      }),
      sourceRow({ id: 's-lucknow', key: 'lucknow_notices', cityId: CITY_IDS.lucknow }),
      sourceRow({ id: 's-national', key: 'pib_rss', cityId: null, method: 'rss' }),
      sourceRow({ id: 's-manual', key: 'manual_one', cityId: CITY_IDS.kanpur, method: 'manual' }),
    ];
    runs.rows = [];
    documents.rows = [];
  });

  const api = (method: 'get' | 'post' | 'patch', path: string) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`);

  async function tokenFor(role: 'admin' | 'editor' | 'viewer') {
    const response = await api('post', 'auth/login')
      .send({ email: `${role}@example.org`, password: PASSWORD })
      .expect(200);
    return `Bearer ${response.body.data.accessToken as string}`;
  }

  describe('GET /admin/sources', () => {
    it('needs a signed-in user', async () => {
      await api('get', 'admin/sources').expect(401);
    });

    it('lets a viewer list the sources of their cities plus state and national ones', async () => {
      const auth = await tokenFor('viewer');
      const response = await api('get', 'admin/sources').set('Authorization', auth).expect(200);
      expect(response.body.data.items.map((s: { key: string }) => s.key).sort()).toEqual([
        'kanpur_notices',
        'manual_one',
        'pib_rss',
      ]);
    });

    it('lets an admin see every city, and filter by city and status', async () => {
      const auth = await tokenFor('admin');
      const all = await api('get', 'admin/sources').set('Authorization', auth).expect(200);
      expect(all.body.data.total).toBe(4);
      const one = await api('get', `admin/sources?city=${CITY_IDS.lucknow}`)
        .set('Authorization', auth)
        .expect(200);
      expect(one.body.data.items.map((s: { key: string }) => s.key)).toEqual(['lucknow_notices']);
    });

    it('refuses a city the user does not work on', async () => {
      const auth = await tokenFor('viewer');
      const response = await api('get', `admin/sources?city=${CITY_IDS.lucknow}`)
        .set('Authorization', auth)
        .expect(403);
      expect(response.body.error.code).toBe('CITY_FORBIDDEN');
    });

    it('rejects a bad status filter', async () => {
      const auth = await tokenFor('admin');
      await api('get', 'admin/sources?status=bogus').set('Authorization', auth).expect(400);
    });
  });

  describe('GET /admin/sources/:key', () => {
    it('returns the detail with status and counters', async () => {
      const auth = await tokenFor('viewer');
      const response = await api('get', 'admin/sources/kanpur_notices')
        .set('Authorization', auth)
        .expect(200);
      expect(response.body.data).toMatchObject({
        key: 'kanpur_notices',
        status: 'active',
        consecutiveFailures: 0,
        lastSuccessAt: null,
      });
    });

    it('answers SOURCE_NOT_FOUND for an unknown key', async () => {
      const auth = await tokenFor('viewer');
      const response = await api('get', 'admin/sources/nope')
        .set('Authorization', auth)
        .expect(404);
      expect(response.body.error.code).toBe('SOURCE_NOT_FOUND');
    });

    it('refuses a source of another city', async () => {
      const auth = await tokenFor('viewer');
      const response = await api('get', 'admin/sources/lucknow_notices')
        .set('Authorization', auth)
        .expect(403);
      expect(response.body.error.code).toBe('CITY_FORBIDDEN');
    });
  });

  describe('PATCH /admin/sources/:key', () => {
    it('is for admins only', async () => {
      for (const role of ['editor', 'viewer'] as const) {
        await api('patch', 'admin/sources/kanpur_notices')
          .set('Authorization', await tokenFor(role))
          .send({ status: 'paused' })
          .expect(403);
      }
    });

    it('pauses and resumes, records the actor and writes one audit row with before and after', async () => {
      const auth = await tokenFor('admin');
      audit.rows = [];
      await api('patch', 'admin/sources/kanpur_notices')
        .set('Authorization', auth)
        .send({ status: 'paused', notes: 'site down for repairs' })
        .expect(200);
      const row = sources.rows.find((r) => r.key === 'kanpur_notices')!;
      expect(row).toMatchObject({
        status: 'paused',
        notes: 'site down for repairs',
        updatedBy: ids.admin,
      });
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({
        action: 'collection.source.update',
        entityType: 'Source',
        entityId: 's-kanpur',
      });
      expect(audit.rows[0]!.before).toMatchObject({ status: 'active' });
      expect(audit.rows[0]!.after).toMatchObject({ status: 'paused' });

      row.consecutiveFailures = 3;
      await api('patch', 'admin/sources/kanpur_notices')
        .set('Authorization', auth)
        .send({ status: 'active' })
        .expect(200);
      expect(row).toMatchObject({ status: 'active', consecutiveFailures: 0 });
    });

    it('cannot set the status to unavailable or touch config fields', async () => {
      const auth = await tokenFor('admin');
      await api('patch', 'admin/sources/kanpur_notices')
        .set('Authorization', auth)
        .send({ status: 'unavailable' })
        .expect(400);
      await api('patch', 'admin/sources/kanpur_notices')
        .set('Authorization', auth)
        .send({ url: 'https://evil.example' })
        .expect(400);
    });

    it('answers SOURCE_NOT_FOUND', async () => {
      const response = await api('patch', 'admin/sources/nope')
        .set('Authorization', await tokenFor('admin'))
        .send({ status: 'paused' })
        .expect(404);
      expect(response.body.error.code).toBe('SOURCE_NOT_FOUND');
    });
  });

  describe('POST /admin/sources/:key/run', () => {
    it('is for editors and admins, not viewers', async () => {
      await api('post', 'admin/sources/kanpur_notices/run')
        .set('Authorization', await tokenFor('viewer'))
        .expect(403);
      await api('post', 'admin/sources/kanpur_notices/run')
        .set('Authorization', await tokenFor('editor'))
        .expect(202);
    });

    it('queues a manual fetch and audits it', async () => {
      const auth = await tokenFor('editor');
      audit.rows = [];
      const response = await api('post', 'admin/sources/kanpur_notices/run')
        .set('Authorization', auth)
        .expect(202);
      expect(response.body.data).toEqual({ key: 'kanpur_notices', queued: true });
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        name: 'collection.fetch',
        data: { sourceKey: 'kanpur_notices', trigger: 'manual' },
      });
      expect(queued[0]!.key).toMatch(/:manual$/);
      expect(audit.rows.map((r) => r.action)).toEqual(['collection.source.run']);
    });

    it('reports queued=false when a manual run of this hour is already waiting', async () => {
      const auth = await tokenFor('editor');
      await api('post', 'admin/sources/kanpur_notices/run').set('Authorization', auth).expect(202);
      const again = await api('post', 'admin/sources/kanpur_notices/run')
        .set('Authorization', auth)
        .expect(202);
      expect(again.body.data.queued).toBe(false);
      expect(queued).toHaveLength(1);
    });

    it('refuses a manual source with SOURCE_MANUAL_ONLY', async () => {
      const response = await api('post', 'admin/sources/manual_one/run')
        .set('Authorization', await tokenFor('editor'))
        .expect(409);
      expect(response.body.error.code).toBe('SOURCE_MANUAL_ONLY');
      expect(queued).toHaveLength(0);
    });

    it('refuses a paused source with SOURCE_PAUSED', async () => {
      sources.rows[0]!.status = 'paused';
      const response = await api('post', 'admin/sources/kanpur_notices/run')
        .set('Authorization', await tokenFor('editor'))
        .expect(409);
      expect(response.body.error.code).toBe('SOURCE_PAUSED');
    });

    it('refuses a source that failed TLS verification with SOURCE_UNAVAILABLE_TLS, but retries other failures', async () => {
      sources.rows[0]!.status = 'unavailable';
      runs.rows = [{ id: 'r1', sourceId: 's-kanpur', errorKind: 'tls' } as FetchRun];
      const auth = await tokenFor('editor');
      const refused = await api('post', 'admin/sources/kanpur_notices/run')
        .set('Authorization', auth)
        .expect(409);
      expect(refused.body.error.code).toBe('SOURCE_UNAVAILABLE_TLS');
      expect(queued).toHaveLength(0);

      runs.rows = [{ id: 'r2', sourceId: 's-kanpur', errorKind: 'http_5xx' } as FetchRun];
      await api('post', 'admin/sources/kanpur_notices/run').set('Authorization', auth).expect(202);
      expect(queued).toHaveLength(1);
    });

    it('refuses a source of another city', async () => {
      const response = await api('post', 'admin/sources/lucknow_notices/run')
        .set('Authorization', await tokenFor('editor'))
        .expect(403);
      expect(response.body.error.code).toBe('CITY_FORBIDDEN');
      expect(queued).toHaveLength(0);
    });
  });

  describe('GET /admin/sources/:key/runs', () => {
    it('returns the runs paginated', async () => {
      const at = new Date('2026-12-17T03:30:00Z');
      runs.rows = Array.from({ length: 3 }, (_, i) => ({
        id: `r${i}`,
        sourceId: 's-kanpur',
        startedAt: at,
        finishedAt: at,
        httpStatus: 200,
        itemsSeen: 5,
        itemsNew: i,
        errorKind: null,
        error: null,
        jobId: 'j',
        createdAt: at,
      }));
      const response = await api('get', 'admin/sources/kanpur_notices/runs?limit=2')
        .set('Authorization', await tokenFor('viewer'))
        .expect(200);
      expect(response.body.data).toMatchObject({ total: 3, limit: 2 });
      expect(response.body.data.items).toHaveLength(2);
      expect(response.body.data.items[0]).not.toHaveProperty('jobId');
    });

    it('is limited to the caller’s cities', async () => {
      await api('get', 'admin/sources/lucknow_notices/runs')
        .set('Authorization', await tokenFor('viewer'))
        .expect(403);
    });
  });

  describe('GET /admin/documents/:id', () => {
    const doc = (overrides: Partial<Document> = {}): Document =>
      ({
        id: randomUUID(),
        sourceId: 's-kanpur',
        originUrl: 'https://site.gov.in/a.pdf',
        fetchedAt: new Date('2026-12-17T03:30:00Z'),
        sha256: 'abc',
        mimeType: 'application/pdf',
        storageKey: 'documents/kanpur_notices/2026/12/abc.pdf',
        sizeBytes: 10,
        titleRaw: 'Notice',
        listedDate: new Date('2026-12-16T00:00:00Z'),
        listingExtra: null,
        pageCount: null,
        pageImageKeys: [],
        containsPersonalData: false,
        createdAt: new Date(),
        ...overrides,
      }) as Document;

    it('is for editors and admins, not viewers', async () => {
      const d = doc();
      documents.rows = [d];
      await api('get', `admin/documents/${d.id}`)
        .set('Authorization', await tokenFor('viewer'))
        .expect(403);
      await api('get', `admin/documents/${d.id}`)
        .set('Authorization', await tokenFor('editor'))
        .expect(200);
    });

    it('returns the metadata and a short-lived link, never the storage key', async () => {
      const d = doc();
      documents.rows = [d];
      const response = await api('get', `admin/documents/${d.id}`)
        .set('Authorization', await tokenFor('editor'))
        .expect(200);
      expect(response.body.data).toMatchObject({
        id: d.id,
        sourceKey: 'kanpur_notices',
        sha256: 'abc',
        listedDate: '2026-12-16',
        url: `https://files.test/${d.storageKey}?s=300`,
        urlExpiresInSeconds: 300,
      });
      expect(response.body.data).not.toHaveProperty('storageKey');
    });

    it('answers DOCUMENT_NOT_FOUND, and 400 for an id that is not a UUID', async () => {
      const auth = await tokenFor('editor');
      const missing = await api('get', `admin/documents/${randomUUID()}`)
        .set('Authorization', auth)
        .expect(404);
      expect(missing.body.error.code).toBe('DOCUMENT_NOT_FOUND');
      await api('get', 'admin/documents/not-a-uuid').set('Authorization', auth).expect(400);
    });

    it('refuses a document of another city', async () => {
      const d = doc({ sourceId: 's-lucknow' });
      documents.rows = [d];
      const response = await api('get', `admin/documents/${d.id}`)
        .set('Authorization', await tokenFor('editor'))
        .expect(403);
      expect(response.body.error.code).toBe('CITY_FORBIDDEN');
    });
  });
});
