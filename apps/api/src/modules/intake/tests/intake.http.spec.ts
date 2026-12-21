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
import { istDate } from '../../../shared/utils/dates';
import { AuditLogRepository } from '../../audit/repositories/audit-log.repository';
import { CitiesService } from '../../cities/services/cities.service';
import { DocumentRepository } from '../../collection/repositories/document.repository';
import { SourceRepository } from '../../collection/repositories/source.repository';
import { SourcesService } from '../../collection/services/sources.service';
import { sourceRow } from '../../collection/tests/collection-fakes';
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
import { IntakeItemRepository } from '../../processing/repositories/intake-item.repository';
import { IntakeModule } from '../intake.module';
import { ChecklistRepository } from '../repositories/checklist.repository';
import { ChecklistService } from '../services/checklist.service';
import { checklistItem, FakeChecklist, FakeDocuments, FakeIntake } from './fakes';

const PASSWORD = 'correct horse battery';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PDF = Buffer.from('%PDF-1.7 test');
const KANPUR_LINE = '33333333-3333-4333-8333-333333333333';
const LUCKNOW_LINE = '44444444-4444-4444-8444-444444444444';

const queued: { name: string; data: Record<string, string>; key: string }[] = [];
let queueDown = false;
const fakeQueue = {
  enqueue: async (
    job: { name: string; idempotencyKey(d: never): string },
    data: Record<string, string>,
  ) => {
    if (queueDown) throw new Error('queue down');
    const key = job.idempotencyKey(data as never);
    if (queued.some((q) => q.key === key)) return null;
    queued.push({ name: job.name, data, key });
    return randomUUID();
  },
};

@Global()
@Module({ providers: [{ provide: QueueService, useValue: fakeQueue }], exports: [QueueService] })
class FakeQueueModule {}

const sourceRows = [
  sourceRow({ id: 's-kanpur', key: 'notice_boards', cityId: CITY_IDS.kanpur, category: 'offline' }),
  sourceRow({
    id: 's-social',
    key: 'official_social',
    cityId: CITY_IDS.kanpur,
    category: 'official_social',
  }),
  sourceRow({ id: 's-lucknow', key: 'lucknow_notices', cityId: CITY_IDS.lucknow }),
];

describe('intake and checklist endpoints (Feature005 §§3-4, 8)', () => {
  let app: INestApplication;
  let users: FakeUserRepository;
  let cityRoles: FakeUserCityRoleRepository;
  let audit: FakeAuditLogRepository;
  let passwords: PasswordService;
  const documents = new FakeDocuments();
  const intake = new FakeIntake();
  const checklist = new FakeChecklist();
  const stored: string[] = [];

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
        IntakeModule,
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
      .useValue(new FakeSessionRepository())
      .overrideProvider(UserCityRoleRepository)
      .useValue(cityRoles)
      .overrideProvider(AuditLogRepository)
      .useValue(audit)
      .overrideProvider(CitiesService)
      .useValue(new FakeCitiesService())
      .overrideProvider(SourcesService)
      .useValue({})
      .overrideProvider(SourceRepository)
      .useValue({ findByKey: async (key: string) => sourceRows.find((s) => s.key === key) ?? null })
      .overrideProvider(DocumentRepository)
      .useValue(documents)
      .overrideProvider(IntakeItemRepository)
      .useValue(intake)
      .overrideProvider(ChecklistRepository)
      .useValue(checklist)
      .overrideProvider(StorageService)
      .useValue({ put: async (key: string) => void stored.push(key) })
      .compile();
    // The config sync is covered in checklist.service.spec.ts.
    jest.spyOn(moduleRef.get(ChecklistService), 'syncFromConfig').mockResolvedValue();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    passwords = moduleRef.get(PasswordService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    users.rows = [];
    cityRoles.assigned.clear();
    audit.rows = [];
    queued.length = 0;
    stored.length = 0;
    queueDown = false;
    documents.rows = [];
    intake.rows = [];
    checklist.ticks = [];
    checklist.items = [
      checklistItem({ id: KANPUR_LINE, cityId: CITY_IDS.kanpur, frequency: 'weekly' }),
      checklistItem({ id: LUCKNOW_LINE, cityId: CITY_IDS.lucknow }),
    ];
    for (const role of ['admin', 'editor', 'viewer'] as const) {
      const user = await users.create({
        email: `${role}@example.org`,
        name: role,
        role,
        passwordHash: await passwords.hash(PASSWORD),
        createdBy: null,
      });
      user.mustChangePassword = false;
      cityRoles.assigned.set(user.id, [CITY_IDS.kanpur]);
    }
  });

  type Role = 'admin' | 'editor' | 'viewer';
  const tokens = { admin: '', editor: '', viewer: '' };
  const http = () => request(app.getHttpServer());
  async function tokenFor(role: 'admin' | 'editor' | 'viewer') {
    const response = await http()
      .post('/api/v1/auth/login')
      .send({ email: `${role}@example.org`, password: PASSWORD })
      .expect(200);
    return `Bearer ${response.body.data.accessToken as string}`;
  }
  const post = (path: string, role: Role = 'editor') =>
    http().post(`/api/v1/admin/${path}`).set('Authorization', tokens[role]);

  beforeEach(async () => {
    for (const role of ['admin', 'editor', 'viewer'] as const) tokens[role] = await tokenFor(role);
  });

  describe('POST /admin/intake/link', () => {
    const social = { url: 'https://social.example.com/post/1#top', sourceKey: 'official_social' };

    it('rejects a social link without a screenshot with SCREENSHOT_REQUIRED', async () => {
      const response = await post('intake/link').send(social).expect(422);
      expect(response.body.error.code).toBe('SCREENSHOT_REQUIRED');
      expect(intake.rows).toHaveLength(0);
      expect(queued).toHaveLength(0);
      expect(stored).toHaveLength(0);
    });

    it('archives the screenshot as evidence and queues render and snapshot', async () => {
      const response = await post('intake/link')
        .field('url', social.url)
        .field('sourceKey', social.sourceKey)
        .attach('screenshot', PNG, 'shot.png')
        .expect(201);
      const [item] = intake.rows;
      expect(item).toMatchObject({ route: 'manual_link', documentId: documents.rows[0]!.id });
      expect(item!.screenshotKey).toBe(documents.rows[0]!.storageKey);
      expect(documents.rows[0]!.originUrl).toBe('https://social.example.com/post/1#gsx-intake');
      expect(response.body.data).toMatchObject({ intakeItemId: item!.id, duplicate: false });
      expect(queued.map((q) => q.name)).toEqual(['processing.render', 'intake.snapshot']);
      expect(audit.rows.map((r) => r.action)).toEqual(['intake.link.create']);
    });

    it('reports a repeat as a duplicate and adds nothing', async () => {
      const send = () =>
        post('intake/link')
          .field('url', social.url)
          .field('sourceKey', social.sourceKey)
          .attach('screenshot', PNG, 'shot.png')
          .expect(201);
      const first = await send();
      const second = await send();
      expect(second.body.data).toMatchObject({
        intakeItemId: first.body.data.intakeItemId,
        duplicate: true,
      });
      expect(intake.rows).toHaveLength(1);
    });

    it('takes an ordinary link without a screenshot and leaves the page to the worker', async () => {
      await post('intake/link')
        .send({ url: 'https://site.example.gov.in/n', sourceKey: 'notice_boards' })
        .expect(201);
      expect(intake.rows[0]).toMatchObject({ documentId: null, status: 'new' });
      expect(queued).toEqual([
        expect.objectContaining({
          name: 'intake.snapshot',
          data: { intakeItemId: intake.rows[0]!.id, url: 'https://site.example.gov.in/n' },
        }),
      ]);
    });

    it('marks the item failed when its snapshot cannot be queued', async () => {
      queueDown = true;
      await post('intake/link')
        .send({ url: 'https://site.example.gov.in/n', sourceKey: 'notice_boards' })
        .expect(500);
      expect(intake.rows[0]).toMatchObject({ status: 'failed', error: 'snapshot_not_queued' });
    });

    it.each(['ftp://x.example.com/a', 'http://127.0.0.1/a', 'http://localhost/a', 'nonsense'])(
      'refuses the address %s',
      async (url) => {
        await post('intake/link').send({ url, sourceKey: 'notice_boards' }).expect(400);
      },
    );

    it('refuses a screenshot that is not an image', async () => {
      await post('intake/link')
        .field('url', social.url)
        .field('sourceKey', social.sourceKey)
        .attach('screenshot', PDF, 'shot.png')
        .expect(400);
    });

    it('enforces sign-in, the editor role, the city and a known source', async () => {
      await http().post('/api/v1/admin/intake/link').send(social).expect(401);
      await post('intake/link', 'viewer').send(social).expect(403);
      const other = await post('intake/link')
        .send({ url: 'https://a.example.com/', sourceKey: 'lucknow_notices' })
        .expect(403);
      expect(other.body.error.code).toBe('CITY_FORBIDDEN');
      await post('intake/link')
        .send({ url: 'https://a.example.com/', sourceKey: 'nope' })
        .expect(404);
    });
  });

  describe('POST /admin/intake/upload', () => {
    const upload = (dateSeen = '2026-01-05') =>
      post('intake/upload')
        .field('kind', 'photo_upload')
        .field('sourceKey', 'notice_boards')
        .field('dateSeen', dateSeen)
        .field('location', 'Collectorate gate');

    it('makes one document and intake item per file and queues each', async () => {
      const response = await upload()
        .attach('files', PNG, 'a.png')
        .attach('files', PDF, 'b.pdf')
        .expect(201);
      expect(response.body.data.items).toHaveLength(2);
      expect(documents.rows.map((d) => d.mimeType)).toEqual(['image/png', 'application/pdf']);
      expect(documents.rows[0]).toMatchObject({
        sourceId: 's-kanpur',
        listingExtra: { dateSeen: '2026-01-05', location: 'Collectorate gate' },
      });
      expect(documents.rows[0]!.originUrl).toMatch(/^urn:gsx:notice_boards:sha256:[0-9a-f]{64}$/);
      expect(intake.rows.map((i) => i.route)).toEqual(['photo_upload', 'photo_upload']);
      expect(queued.map((q) => q.name)).toEqual(['processing.render', 'processing.render']);
    });

    it('stores nothing when any file has the wrong content', async () => {
      await upload()
        .attach('files', PNG, 'a.png')
        .attach('files', Buffer.from('<html>'), 'b.pdf')
        .expect(400);
      expect(documents.rows).toHaveLength(0);
      expect(stored).toHaveLength(0);
    });

    it('refuses no file, a future or impossible date, and more than ten files', async () => {
      await upload().expect(400);
      await upload('2999-01-01').attach('files', PNG, 'a.png').expect(400);
      await upload('2026-02-30').attach('files', PNG, 'a.png').expect(400);
      const many = upload();
      for (let i = 0; i < 11; i++) many.attach('files', PNG, `${i}.png`);
      await many.expect(400);
      expect(intake.rows).toHaveLength(0);
    });

    it('refuses a viewer', async () => {
      await post('intake/upload', 'viewer').field('kind', 'press_note').expect(403);
    });
  });

  describe('checklist', () => {
    const today = (role: Role) =>
      http().get('/api/v1/admin/checklist/today').set('Authorization', tokens[role]);

    it('shows an editor only their cities, with overdue weekly lines', async () => {
      const { body: response } = await today('editor');
      expect(response.data.date).toBe(istDate(new Date()));
      expect(response.data.items.map((i: { id: string }) => i.id)).toEqual([KANPUR_LINE]);
      const all = await today('admin');
      expect(all.body.data.items).toHaveLength(2);
      await today('viewer').expect(403);
    });

    it('ticks once per IST day and audits each request with the line', async () => {
      const first = await post(`checklist/${KANPUR_LINE}/tick`).send({ note: 'seen' }).expect(200);
      expect(first.body.data.today).toMatchObject({ date: istDate(new Date()), note: 'seen' });
      expect(first.body.data.overdue).toBe(false);
      const second = await post(`checklist/${KANPUR_LINE}/tick`).send({}).expect(200);
      expect(second.body.data.today.note).toBe('seen');
      expect(checklist.ticks).toHaveLength(1);
      expect(
        audit.rows.filter((r) => r.action === 'intake.checklist.tick').map((r) => r.entityId),
      ).toEqual([KANPUR_LINE, KANPUR_LINE]);
    });

    it('refuses another city, an unknown line, a bad id and a viewer', async () => {
      const other = await post(`checklist/${LUCKNOW_LINE}/tick`).expect(403);
      expect(other.body.error.code).toBe('CITY_FORBIDDEN');
      await post(`checklist/${randomUUID()}/tick`).expect(404);
      await post('checklist/abc/tick').expect(400);
      await post(`checklist/${KANPUR_LINE}/tick`, 'viewer').expect(403);
    });
  });
});
