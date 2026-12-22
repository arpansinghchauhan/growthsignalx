import { Logger, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { resolve } from 'node:path';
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
import { EditionReviewRepository } from '../repositories/edition-review.repository';
import { ReviewRepository, type ReviewRecord } from '../repositories/review.repository';
import { ReviewModule } from '../review.module';
import { EDITION_GSX, EDITION_JB, FakeEditionReview, FakeReview, reviewRecord } from './fakes';

const PASSWORD = 'correct horse battery';
const KANPUR = '33333333-3333-4333-8333-333333333333';
const LUCKNOW = '44444444-4444-4444-8444-444444444444';
const ROOT = resolve(__dirname, '../../../../../..');

describe('edition copies tab and publish gate endpoints (Feature005 §§5, 6, 8)', () => {
  let app: INestApplication;
  let users: FakeUserRepository;
  let cityRoles: FakeUserCityRoleRepository;
  let audit: FakeAuditLogRepository;
  let passwords: PasswordService;
  const review = new FakeReview();
  const editions = new FakeEditionReview(review);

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
        loadConfig(
          {
            DATABASE_URL: 'postgresql://u:p@localhost/x',
            NODE_ENV: 'test',
            ELECTION_SILENCE: 'true',
          },
          ROOT,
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
      .useValue(audit)
      .overrideProvider(CitiesService)
      .useValue(new FakeCitiesService())
      .overrideProvider(ReviewRepository)
      .useValue(review)
      .overrideProvider(EditionReviewRepository)
      .useValue(editions)
      .overrideProvider(StorageService)
      .useValue({ signedUrl: async (key: string) => `https://files.test/${key}` })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    passwords = moduleRef.get(PasswordService);
    // Four password hashes and logins once, not before every test: it is slow under a full run.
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
  }, 60_000);
  afterAll(() => app.close());

  type Who = 'admin' | 'editor' | 'second' | 'viewer';
  const tokens = {} as Record<Who, string>;
  const http = () => request(app.getHttpServer());
  const base = '/api/v1/admin/review/records';
  const auth = (who: Who) => ({ Authorization: tokens[who] });
  const get = (path: string, who: Who = 'editor') => http().get(`${base}/${path}`).set(auth(who));
  const post = (path: string, who: Who = 'editor') => http().post(`${base}/${path}`).set(auth(who));
  const patch = (path: string, who: Who = 'editor') =>
    http().patch(`${base}/${path}`).set(auth(who));
  const rev = (id = KANPUR) => review.records.find((r) => r.id === id)!.updatedAt.toISOString();
  const record = (id = KANPUR) => review.records.find((r) => r.id === id)!;
  const copyPath = (edition: string, id = KANPUR) => `${id}/edition-copies/${edition}`;
  const failingRules = (body: { error: { details: { failing: { rule: number }[] } } }) =>
    body.error.details.failing.map((rule) => rule.rule);

  /** Evidence a reviewer has verified, the way the review screen leaves it. */
  const evidenceRow = (fieldName: string, value: unknown, quote: string) => ({
    ...record().evidence[0]!,
    fieldName,
    value,
    quote,
    verified: true,
  });

  /** A record that passes rules 1 to 5, so each test breaks one thing. */
  function makeReady(target: ReviewRecord) {
    Object.assign(target, {
      contentType: 'deadline',
      titleHi: 'पंजीकरण',
      whatToDoHi: 'आवेदन करें',
      lifecycle: 'in_review',
      evidence: [
        evidenceRow('titleHi', 'पंजीकरण', 'पंजीकरण'),
        evidenceRow('lastDate', '2027-01-15', 'अंतिम तिथि 15 जनवरी 2027'),
        evidenceRow('whatToDoHi', 'आवेदन करें', 'आवेदन करें'),
        evidenceRow('officialLink', 'https://up.gov.in/x', 'https://up.gov.in/x'),
      ],
    });
  }

  beforeEach(() => {
    audit.rows = [];
    editions.rows = [];
    editions.editionRows[0]!.status = 'live';
    editions.editionRows[0]!.bannedWords = [];
    review.records = [
      reviewRecord({ id: KANPUR, cityId: CITY_IDS.kanpur }),
      reviewRecord({ id: LUCKNOW, cityId: CITY_IDS.lucknow }),
    ];
    makeReady(record());
  });

  /** Drafts a copy for one edition through the API and returns the screen's next revision. */
  async function draft(editionId: string, text: Record<string, unknown> = {}) {
    const response = await patch(copyPath(editionId))
      .send({ revision: rev(), title: 'Registration closes', summary: 'Apply on time.', ...text })
      .expect(200);
    return response.body.data;
  }

  it('refuses viewers and anonymous callers on every route', async () => {
    const body = { revision: rev() };
    await get(`${KANPUR}/gate`, 'viewer').expect(403);
    await get(`${KANPUR}/edition-copies`, 'viewer').expect(403);
    await patch(copyPath(EDITION_JB), 'viewer')
      .send({ ...body, title: 'x' })
      .expect(403);
    await post(`${copyPath(EDITION_JB)}/approve`, 'viewer')
      .send(body)
      .expect(403);
    await post(`${copyPath(EDITION_JB)}/unapprove`, 'viewer')
      .send(body)
      .expect(403);
    await post(`${KANPUR}/clear-pii`, 'viewer')
      .send({ ...body, note: 'ok' })
      .expect(403);
    await http().get(`${base}/${KANPUR}/gate`).expect(401);
  });

  it("keeps another city's record closed on every new route", async () => {
    const body = { revision: rev(LUCKNOW) };
    const codes = await Promise.all([
      get(`${LUCKNOW}/gate`),
      get(`${LUCKNOW}/edition-copies`),
      patch(copyPath(EDITION_JB, LUCKNOW)).send({ ...body, title: 'x' }),
      post(`${copyPath(EDITION_JB, LUCKNOW)}/approve`).send(body),
      post(`${copyPath(EDITION_JB, LUCKNOW)}/unapprove`).send(body),
      post(`${LUCKNOW}/clear-pii`).send({ ...body, note: 'ok' }),
    ]);
    for (const response of codes) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('CITY_FORBIDDEN');
    }
    await get(`${LUCKNOW}/gate`, 'admin').expect(200);
  });

  describe('GET gate', () => {
    it('lists all eight rules for each edition and says which fail', async () => {
      const response = await get(`${KANPUR}/gate`).expect(200);
      const { editions: rows } = response.body.data;
      expect(rows.map((row: { editionSlug: string }) => row.editionSlug)).toEqual([
        'jaankar-bano',
        'growthsignalx',
      ]);
      const jb = rows[0];
      expect(jb.rules.map((rule: { rule: number }) => rule.rule)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      // No copy yet: only rule 6 fails for the live edition; the planned one also fails rule 8.
      expect(
        jb.rules
          .filter((rule: { passed: boolean }) => !rule.passed)
          .map((r: { rule: number }) => r.rule),
      ).toEqual([6]);
      expect(
        rows[1].rules
          .filter((rule: { passed: boolean }) => !rule.passed)
          .map((r: { rule: number }) => r.rule),
      ).toEqual([6, 8]);
    });

    it('answers for one edition, and 404 for an unknown one', async () => {
      const one = await get(`${KANPUR}/gate?editionId=${EDITION_GSX}`).expect(200);
      expect(one.body.data.editions).toHaveLength(1);
      const unknown = await get(`${KANPUR}/gate?editionId=${KANPUR}`).expect(404);
      expect(unknown.body.error.code).toBe('NOT_FOUND');
      await get(`${KANPUR}/gate?editionId=nope`).expect(400);
    });
  });

  describe('approving a copy enforces the gate, one test per rule', () => {
    const approve = (revision = rev()) =>
      post(`${copyPath(EDITION_JB)}/approve`).send({ revision });
    const expectGateFailure = async (rule: number) => {
      const response = await approve().expect(422);
      expect(response.body.error.code).toBe('RECORD_PUBLISH_GATE_FAILED');
      expect(failingRules(response.body)).toEqual([rule]);
      expect(editions.rows.some((row) => row.status === 'approved')).toBe(false);
    };

    it('passes when all rules hold: the copy becomes approved and the action is audited', async () => {
      await draft(EDITION_JB, { summary: 'Last date is 15 January 2027.' });
      const response = await approve().expect(200);
      const column = response.body.data.editions[0];
      expect(column.copy.status).toBe('approved');
      expect(column.gate.passed).toBe(true);
      expect(audit.rows.map((row) => row.action)).toEqual([
        'review.copy.edit',
        'review.copy.approve',
      ]);
    });

    it('rule 1: a required field without verified evidence', async () => {
      await draft(EDITION_JB);
      record().evidence.find((row) => row.fieldName === 'officialLink')!.verified = false;
      await expectGateFailure(1);
    });

    it.each(['C', 'D'])(
      'rule 2: a record with only tier %s sources can never be approved',
      async (tier) => {
        await draft(EDITION_JB);
        (record().sources[0] as unknown as { tier: string }).tier = tier;
        await expectGateFailure(2);
      },
    );

    it('rule 3: a pending personal-data check, then a finding, then a stale certificate', async () => {
      await draft(EDITION_JB);
      Object.assign(record(), { piiCheckedAt: null, piiCheckedVersion: null });
      await expectGateFailure(3);
      Object.assign(record(), { piiCheckedAt: new Date(), piiCheckedVersion: 1 });
      record().hasPersonalDataRisk = true;
      await expectGateFailure(3);
      record().hasPersonalDataRisk = false;
      record().version = 2;
      await expectGateFailure(3);
    });

    it('rule 4: an election-tagged record while ELECTION_SILENCE=true', async () => {
      await draft(EDITION_JB);
      record().tags = ['election'];
      await expectGateFailure(4);
    });

    it('rule 5: a phone number in the record text', async () => {
      await draft(EDITION_JB);
      record().evidence[1]!.quote = 'अंतिम तिथि, पूछताछ 9876543210';
      await expectGateFailure(5);
    });

    it('rule 6: no copy at all', async () => {
      await expectGateFailure(6);
    });

    it('rule 6: a copy that holds a figure the verified evidence does not state', async () => {
      await draft(EDITION_JB);
      editions.rows[0]!.summary = 'Last date is 20 January 2027.';
      await expectGateFailure(6);
    });

    it('rule 7: a banned word in the copy of the edition that bans it', async () => {
      editions.editionRows[0]!.bannedWords = ['guaranteed'];
      await draft(EDITION_JB, { summary: 'A guaranteed place.' });
      await expectGateFailure(7);
    });

    it('rule 8 does not stop an editor approving a copy for a planned edition ahead of launch', async () => {
      await draft(EDITION_GSX);
      const response = await post(`${copyPath(EDITION_GSX)}/approve`)
        .send({ revision: rev() })
        .expect(200);
      expect(response.body.data.editions[1].copy.status).toBe('approved');
      // The same copy still cannot publish: its gate fails rule 8 until the edition is live.
      const failing = response.body.data.editions[1].gate.rules.filter(
        (rule: { passed: boolean }) => !rule.passed,
      );
      expect(failing.map((rule: { rule: number }) => rule.rule)).toEqual([8]);
    });

    it('refuses a copy that is not a draft, and a stale screen', async () => {
      await draft(EDITION_JB);
      const stale = await approve('2020-01-01T00:00:00.000Z').expect(409);
      expect(stale.body.error.code).toBe('RECORD_CHANGED');
      await approve().expect(200);
      const again = await approve().expect(409);
      expect(again.body.error.code).toBe('RECORD_INVALID_TRANSITION');
    });
  });

  it('keeps a record live-ready for one edition while the other copy is a draft', async () => {
    await draft(EDITION_JB);
    await draft(EDITION_GSX);
    const approved = await post(`${copyPath(EDITION_JB)}/approve`)
      .send({ revision: rev() })
      .expect(200);
    const [jb, gsx] = approved.body.data.editions;
    expect(jb.copy.status).toBe('approved');
    expect(jb.gate.passed).toBe(true);
    expect(gsx.copy.status).toBe('draft');
    expect(gsx.gate.passed).toBe(false);
    // Taking one edition's copy back leaves the other untouched.
    const back = await post(`${copyPath(EDITION_JB)}/unapprove`)
      .send({ revision: rev() })
      .expect(200);
    expect(back.body.data.editions.map((c: { copy: { status: string } }) => c.copy.status)).toEqual(
      ['draft', 'draft'],
    );
  });

  describe('editing a copy', () => {
    it('creates a draft in the edition language and returns every column', async () => {
      const data = await draft(EDITION_GSX, { fits: true });
      expect(data.editions[1].copy).toMatchObject({
        status: 'draft',
        language: 'en',
        title: 'Registration closes',
        version: 1,
      });
      expect(data.editions[0].copy).toBeNull();
    });

    it('sends an approved copy back to draft when its text changes', async () => {
      await draft(EDITION_JB);
      await post(`${copyPath(EDITION_JB)}/approve`)
        .send({ revision: rev() })
        .expect(200);
      const response = await patch(copyPath(EDITION_JB))
        .send({ revision: rev(), summary: 'Apply soon.' })
        .expect(200);
      expect(response.body.data.editions[0].copy).toMatchObject({ status: 'draft', version: 2 });
    });

    it('blocks a figure that is not in the record evidence (EVIDENCE_REQUIRED)', async () => {
      const response = await patch(copyPath(EDITION_JB))
        .send({ revision: rev(), summary: 'Last date is 20 January 2027.' })
        .expect(400);
      expect(response.body.error.code).toBe('EVIDENCE_REQUIRED');
      expect(response.body.error.details.figures).toEqual(['20']);
      expect(editions.rows).toHaveLength(0);
    });

    it('accepts the figures the evidence states, in Devanagari or ASCII digits', async () => {
      await patch(copyPath(EDITION_JB))
        .send({ revision: rev(), summary: 'अंतिम तिथि १५ जनवरी २०२७' })
        .expect(200);
    });

    it('refuses a phone number in the copy', async () => {
      const response = await patch(copyPath(EDITION_JB))
        .send({ revision: rev(), whatToDo: 'Call 9876543210' })
        .expect(400);
      expect(response.body.error.code).toBe('PERSONAL_DATA_NOT_ALLOWED');
    });

    it('needs at least one change, a valid edition and a revision', async () => {
      await patch(copyPath(EDITION_JB)).send({ revision: rev() }).expect(400);
      await patch(copyPath(KANPUR)).send({ revision: rev(), title: 'x' }).expect(404);
      await patch(copyPath(EDITION_JB)).send({ title: 'x' }).expect(400);
    });

    it('does not let a second editor write while the first holds the lock', async () => {
      await draft(EDITION_JB);
      const response = await patch(copyPath(EDITION_JB), 'second')
        .send({ revision: rev(), title: 'Other' })
        .expect(409);
      expect(response.body.error.code).toBe('RECORD_LOCKED');
      const approve = await post(`${copyPath(EDITION_JB)}/approve`, 'second')
        .send({ revision: rev() })
        .expect(409);
      expect(approve.body.error.code).toBe('RECORD_LOCKED');
    });

    it('does not edit the copy of a record that is no longer in review, or a published copy', async () => {
      await draft(EDITION_JB);
      editions.rows[0]!.status = 'published';
      const published = await patch(copyPath(EDITION_JB))
        .send({ revision: rev(), title: 'New' })
        .expect(409);
      expect(published.body.error.code).toBe('RECORD_INVALID_TRANSITION');
      record().lifecycle = 'published';
      const closed = await patch(copyPath(EDITION_JB))
        .send({ revision: rev(), title: 'New' })
        .expect(409);
      expect(closed.body.error.code).toBe('RECORD_INVALID_TRANSITION');
    });

    it('does not take back a copy that is not approved', async () => {
      await draft(EDITION_JB);
      const response = await post(`${copyPath(EDITION_JB)}/unapprove`)
        .send({ revision: rev() })
        .expect(409);
      expect(response.body.error.code).toBe('RECORD_INVALID_TRANSITION');
    });
  });

  describe('clearing a personal-data finding', () => {
    const clear = (body: object = { note: 'The number is the office helpline.' }) =>
      post(`${KANPUR}/clear-pii`).send({ revision: rev(), ...body });

    it('clears a finished check that found something, keeps the note in the audit log', async () => {
      record().hasPersonalDataRisk = true;
      const response = await clear().expect(200);
      expect(response.body.data.hasPersonalDataRisk).toBe(false);
      expect(audit.rows.at(-1)).toMatchObject({
        action: 'review.record.clear_pii',
        after: { hasPersonalDataRisk: false, note: 'The number is the office helpline.' },
      });
    });

    it('needs a note', async () => {
      record().hasPersonalDataRisk = true;
      const response = await clear({ note: '   ' }).expect(400);
      expect(response.body.error.code).toBe('REASON_REQUIRED');
      expect(record().hasPersonalDataRisk).toBe(true);
    });

    it('can never clear a pending, failed or stale check', async () => {
      record().hasPersonalDataRisk = true;
      Object.assign(record(), { piiCheckedAt: null, piiCheckedVersion: null });
      const pending = await clear().expect(409);
      expect(pending.body.error.details.reason).toBe('pii_check_not_completed');
      Object.assign(record(), { piiCheckedAt: new Date(), piiCheckedVersion: 1, version: 2 });
      await clear().expect(409);
      expect(record().hasPersonalDataRisk).toBe(true);
    });

    it('has nothing to clear on a record that was not flagged', async () => {
      const response = await clear().expect(409);
      expect(response.body.error.details.reason).toBe('no_personal_data_flagged');
    });

    it('makes rule 3 pass once cleared', async () => {
      await draft(EDITION_JB);
      record().hasPersonalDataRisk = true;
      await post(`${copyPath(EDITION_JB)}/approve`)
        .send({ revision: rev() })
        .expect(422);
      await clear().expect(200);
      await post(`${copyPath(EDITION_JB)}/approve`)
        .send({ revision: rev() })
        .expect(200);
    });
  });
});
