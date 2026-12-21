import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

/**
 * The constraints of the additive migration 20261221000000_edition_copy_city_checklist_lock_health
 * (RecordEditionCopy, RecordCity, ChecklistItem/ChecklistTick, Record soft lock, HealthAlert),
 * checked against the real isolated test database with synthetic rows only. No feature code runs:
 * each scenario is a raw insert or update and the test reads which constraint answered.
 *
 * Isolation: the whole scenario runs inside ONE transaction that is rolled back at the end, and
 * each statement under test runs inside a savepoint, so a refused statement does not poison the
 * rest. Nothing is deleted or truncated to clean up (ChecklistTick refuses both, by design), the
 * test database keeps no residue, and rows that exist before the run are never touched for good.
 *
 * Runs in a child process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas).
 */
const SCRIPT = `
const { randomUUID } = require('node:crypto');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('./dist/core/database/generated/client');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const sfx = randomUUID().slice(0, 8);
const out = {};
class Rollback extends Error {}

const city = (slug) => ({ slug, nameHi: 'टेस्ट', nameEn: 'Test', stateCode: 'UP', centreLat: 26.4, centreLng: 80.3, status: 'coming_soon', promiseLineHi: 'टेस्ट', sortOrder: 99 });
const edition = (slug) => ({ slug, name: 'टेस्ट', nameLatin: 'Test', domains: [], defaultLanguage: 'hi', languages: ['hi'], theme: 't', tagline: 't', footerLine: 't', parentLine: 't', voice: 't', contentTypeWeights: {}, bannedWords: [], status: 'planned' });
const record = (slug) => ({ slug, contentType: 'benefit', pillar: 'money_benefit', scope: 'city', titleHi: 'टेस्ट', tags: [], suggestedAudiences: [], suggestedAreas: [] });
const source = (key, extra) => ({ key, name: 'x', category: 'x', tier: 'A', priority: 'daily', method: 'manual', ...extra });
const NIL = '00000000-0000-0000-0000-000000000000';

async function scenario(tx) {
  let n = 0;
  /** What a statement did: 'ok', or the first words of the error that refused it. */
  async function outcome(fn) {
    const sp = 'sp' + n++;
    await tx.$executeRawUnsafe('SAVEPOINT ' + sp);
    try {
      await fn();
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT ' + sp);
      return 'ok';
    } catch (error) {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT ' + sp);
      const text = String((error && error.message) || error);
      const code = error && error.code ? error.code + ' ' : '';
      return code + text.split('\\n').filter(Boolean).pop().slice(0, 160);
    }
  }
  const raw = (sql, ...args) => () => tx.$executeRawUnsafe(sql, ...args);

  const c1 = await tx.city.create({ data: city('zz-schema-a-' + sfx) });
  const c2 = await tx.city.create({ data: city('zz-schema-b-' + sfx) });
  const e1 = await tx.edition.create({ data: edition('zz-schema-a-' + sfx) });
  const e2 = await tx.edition.create({ data: edition('zz-schema-b-' + sfx) });
  const r1 = await tx.record.create({ data: record('zz-schema-a-' + sfx) });
  const r2 = await tx.record.create({ data: record('zz-schema-b-' + sfx) });
  const src = await tx.source.create({ data: source('zz_schema_' + sfx) });
  const src2 = await tx.source.create({ data: source('zz_schema2_' + sfx) });
  const user = randomUUID();
  // Alerts with no source that already exist (a real run of the monitor) must not decide this test.
  await tx.$executeRawUnsafe('UPDATE "HealthAlert" SET status = \\'resolved\\' WHERE "sourceId" IS NULL AND status <> \\'resolved\\'');

  // --- Record soft lock (GSX-30)
  out.lockDefaultsNull = [r1.lockedBy, r1.lockedUntil];
  const until = new Date(Date.now() + 30 * 60 * 1000);
  await tx.record.update({ where: { id: r1.id }, data: { lockedBy: user, lockedUntil: until } });
  const locked = await tx.record.findUnique({ where: { id: r1.id } });
  out.lockStored = [locked.lockedBy === user, locked.lockedUntil.getTime() === until.getTime()];
  out.lockIndex = (await tx.$queryRawUnsafe("SELECT indexdef FROM pg_indexes WHERE tablename = 'Record' AND indexname = 'Record_lockedBy_lockedUntil_idx'")).length;
  out.lockOldCodeInsert = await outcome(raw(
    'INSERT INTO "Record" (id, slug, "contentType", pillar, scope, "titleHi", tags, "suggestedAudiences", "suggestedAreas", "updatedAt") VALUES (gen_random_uuid(), $1, \\'benefit\\', \\'money_benefit\\', \\'city\\', \\'x\\', \\'{}\\', \\'{}\\', \\'{}\\', now())', 'zz-schema-old-' + sfx));

  // --- RecordEditionCopy (GSX-27)
  const copy = (recordId, editionId, extra) => tx.recordEditionCopy.create({ data: { recordId, editionId, fits: true, language: 'hi', ...extra } });
  const first = await copy(r1.id, e1.id);
  out.copyDefaults = [first.status, first.version, first.title, first.publishedAt, first.deletedAt];
  out.copyDuplicate = await outcome(() => copy(r1.id, e1.id));
  out.copyOtherEdition = await outcome(() => copy(r1.id, e2.id, { fits: false, fitReason: 'not relevant' }));
  out.copyOtherRecord = await outcome(() => copy(r2.id, e1.id));
  out.copyUnknownRecord = await outcome(() => copy(randomUUID(), e1.id));
  out.copyUnknownEdition = await outcome(() => copy(r1.id, randomUUID()));
  out.copyBadStatus = await outcome(raw('UPDATE "RecordEditionCopy" SET status = \\'live\\' WHERE id = $1::uuid', first.id));
  out.copyRecordDeleteBlocked = await outcome(raw('DELETE FROM "Record" WHERE id = $1::uuid', r1.id));
  // withdrawn and deleted are different things; a deleted copy still holds its pair, so it is reactivated
  await tx.recordEditionCopy.update({ where: { id: first.id }, data: { status: 'withdrawn' } });
  out.copyWithdrawnKeepsPair = [(await tx.recordEditionCopy.findUnique({ where: { id: first.id } })).deletedAt, await outcome(() => copy(r1.id, e1.id))];
  await tx.recordEditionCopy.update({ where: { id: first.id }, data: { deletedAt: new Date() } });
  out.copyDeletedHoldsPair = await outcome(() => copy(r1.id, e1.id));
  await tx.recordEditionCopy.update({ where: { id: first.id }, data: { deletedAt: null, status: 'draft' } });
  const revived = await tx.recordEditionCopy.findUnique({ where: { id: first.id } });
  out.copyReactivated = [revived.deletedAt, revived.status, await tx.recordEditionCopy.count({ where: { recordId: r1.id, editionId: e1.id } })];

  // --- RecordCity (GSX-26)
  const rc = (recordId, cityId, extra) => tx.recordCity.create({ data: { recordId, cityId, ...extra } });
  const primary = await rc(r1.id, c1.id, { isPrimary: true });
  const secondary = await rc(r2.id, c1.id);
  out.cityDefaults = [secondary.isPrimary, secondary.deletedAt];
  out.cityPrimaryStored = primary.isPrimary;
  out.cityDuplicate = await outcome(() => rc(r1.id, c1.id));
  out.citySecondCity = await outcome(() => rc(r1.id, c2.id));
  out.cityUnknownCity = await outcome(() => rc(r1.id, randomUUID()));
  await tx.recordCity.update({ where: { id: primary.id }, data: { deletedAt: new Date() } });
  out.cityDeletedHoldsPair = await outcome(() => rc(r1.id, c1.id));
  await tx.recordCity.update({ where: { id: primary.id }, data: { deletedAt: null } });
  out.cityReactivated = [(await tx.recordCity.findUnique({ where: { id: primary.id } })).deletedAt, await tx.recordCity.count({ where: { recordId: r1.id, cityId: c1.id } })];

  // --- ChecklistItem and ChecklistTick (GSX-29)
  const item = (cityId, key, extra) => tx.checklistItem.create({ data: { cityId, key, labelHi: 'क', labelEn: 'k', frequency: 'daily', sortOrder: 1, ...extra } });
  const i1 = await item(c1.id, 'kda_home');
  out.itemDuplicate = await outcome(() => item(c1.id, 'kda_home'));
  out.itemSameKeyOtherCity = await outcome(() => item(c2.id, 'kda_home'));
  out.itemBadFrequency = await outcome(raw('UPDATE "ChecklistItem" SET frequency = \\'monthly\\' WHERE id = $1::uuid', i1.id));
  out.itemUnknownCity = await outcome(() => item(randomUUID(), 'x'));
  const tick = (itemId, date, extra) => tx.checklistTick.create({ data: { itemId, date: new Date(date), tickedBy: user, ...extra } });
  await tick(i1.id, '2026-12-22');
  out.tickDuplicateDay = await outcome(() => tick(i1.id, '2026-12-22', { note: 'again' }));
  out.tickNextDay = await outcome(() => tick(i1.id, '2026-12-23'));
  // 20:00 UTC on 21 Dec is 01:30 IST on 22 Dec: the IST day is what the column holds, and a date has no time.
  out.tickColumnType = (await tx.$queryRawUnsafe("SELECT data_type FROM information_schema.columns WHERE table_name = 'ChecklistTick' AND column_name = 'date'"))[0].data_type;
  out.tickUnknownItem = await outcome(() => tick(randomUUID(), '2026-12-22'));
  out.tickUpdate = await outcome(raw('UPDATE "ChecklistTick" SET note = \\'edited\\' WHERE "itemId" = $1::uuid', i1.id));
  out.tickDelete = await outcome(raw('DELETE FROM "ChecklistTick" WHERE "itemId" = $1::uuid', i1.id));
  out.tickItemDeleteBlocked = await outcome(raw('DELETE FROM "ChecklistItem" WHERE id = $1::uuid', i1.id));
  const ticksBefore = await tx.checklistTick.count({ where: { itemId: i1.id } });
  out.tickTruncate = await outcome(raw('TRUNCATE "ChecklistTick"'));
  out.tickTruncateCascadeFromItem = await outcome(raw('TRUNCATE "ChecklistItem" CASCADE'));
  out.tickTruncateBoth = await outcome(raw('TRUNCATE "ChecklistTick", "ChecklistItem" CASCADE'));
  out.tickRowsSurviveTruncate = [ticksBefore, await tx.checklistTick.count({ where: { itemId: i1.id } })];
  out.itemSoftDelete = await outcome(() => tx.checklistItem.update({ where: { id: i1.id }, data: { deletedAt: new Date() } }));

  // --- HealthAlert (GSX-39)
  const alert = (kind, sourceId, extra) => tx.healthAlert.create({ data: { kind, severity: 'warning', sourceId, message: 'm', ...extra } });
  const resolve = (id) => tx.healthAlert.update({ where: { id }, data: { status: 'resolved', resolvedAt: new Date() } });
  const a1 = await alert('source_failing', src.id);
  out.alertDefaults = [a1.status, a1.occurrences, a1.details, a1.acknowledgedAt, a1.resolvedAt, a1.deletedAt];
  out.alertDuplicateOpen = await outcome(() => alert('source_failing', src.id));
  out.alertOtherSource = await outcome(() => alert('source_failing', src2.id));
  out.alertOtherKind = await outcome(() => alert('source_stale', src.id));
  // a global alert of the same kind as a source alert does not collide with it, and vice versa
  const global = await alert('source_failing', null);
  out.alertGlobalBesideSource = global.sourceId;
  out.alertDuplicateGlobal = await outcome(() => alert('source_failing', null));
  out.alertOtherGlobalKind = await outcome(() => alert('ai_failures', null));
  // a source whose id is the nil uuid is a real source: it takes part in the per-source rule only
  const nilSource = await tx.source.create({ data: source('zz_schema_nil_' + sfx, { id: NIL }) });
  const nilAlert = await alert('queue_backlog', nilSource.id);
  const nilGlobal = await alert('queue_backlog', null);
  out.alertNilSourceBesideGlobal = [nilAlert.sourceId, nilGlobal.sourceId];
  out.alertNilSourceDuplicate = await outcome(() => alert('queue_backlog', NIL));
  out.alertNilGlobalDuplicate = await outcome(() => alert('queue_backlog', null));
  // acknowledged still counts; resolved frees the slot (per source and for system alerts)
  await tx.healthAlert.update({ where: { id: a1.id }, data: { status: 'acknowledged', acknowledgedBy: user, acknowledgedAt: new Date() } });
  await tx.healthAlert.update({ where: { id: global.id }, data: { status: 'acknowledged', acknowledgedBy: user, acknowledgedAt: new Date() } });
  out.alertDuplicateWhileAcknowledged = await outcome(() => alert('source_failing', src.id));
  out.alertGlobalDuplicateWhileAcknowledged = await outcome(() => alert('source_failing', null));
  await resolve(a1.id);
  await resolve(global.id);
  out.alertAfterResolved = await outcome(() => alert('source_failing', src.id));
  out.alertGlobalAfterResolved = await outcome(() => alert('source_failing', null));
  out.alertManyResolved = await outcome(async () => {
    for (let i = 0; i < 3; i++) await resolve((await alert('source_tls', src.id, { severity: 'critical' })).id);
    for (let i = 0; i < 3; i++) await resolve((await alert('source_blocked', null, { severity: 'critical' })).id);
  });
  // a soft-deleted unresolved alert still holds its slot; resolving it frees the slot
  const toHide = await alert('review_backlog', src.id);
  await tx.healthAlert.update({ where: { id: toHide.id }, data: { deletedAt: new Date() } });
  out.alertDeletedHoldsSlot = await outcome(() => alert('review_backlog', src.id));
  await resolve(toHide.id);
  out.alertDeletedThenResolved = await outcome(() => alert('review_backlog', src.id));
  out.alertZeroOccurrences = await outcome(() => alert('checklist_missed', null, { occurrences: 0 }));
  out.alertBadKind = await outcome(raw('UPDATE "HealthAlert" SET kind = \\'nonsense\\' WHERE id = $1::uuid', a1.id));
  out.alertUnknownSource = await outcome(() => alert('source_blocked', randomUUID()));
  out.alertSourceDeleteBlocked = await outcome(raw('DELETE FROM "Source" WHERE id = $1::uuid', src.id));
  out.indexes = (await tx.$queryRawUnsafe("SELECT indexname FROM pg_indexes WHERE tablename = 'HealthAlert' AND indexname LIKE 'HealthAlert_one_unresolved%' ORDER BY 1")).map((r) => r.indexname);
}

(async () => {
  const before = await prisma.checklistTick.count();
  try {
    await prisma.$transaction(async (tx) => {
      await scenario(tx);
      throw new Rollback();
    }, { timeout: 90000, maxWait: 20000 });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  // The rollback left nothing behind.
  out.residue = [
    await prisma.city.count({ where: { slug: { startsWith: 'zz-schema-' } } }),
    await prisma.edition.count({ where: { slug: { startsWith: 'zz-schema-' } } }),
    await prisma.record.count({ where: { slug: { startsWith: 'zz-schema-' } } }),
    await prisma.source.count({ where: { key: { startsWith: 'zz_schema' } } }),
    await prisma.source.count({ where: { id: NIL } }),
    await prisma.healthAlert.count({ where: { message: 'm' } }),
    (await prisma.checklistTick.count()) - before,
  ];
  console.log('RESULT ' + JSON.stringify(out));
  await prisma.$disconnect();
})().catch(async (error) => { console.error(String((error && error.stack) || error)); await prisma.$disconnect(); process.exit(1); });
`;

type Outcomes = Record<string, unknown>;

const unique = /P2002 Unique constraint failed/;
const foreignKey = /P2003 Foreign key constraint/;
const uniqueIndex = /Unique constraint failed|duplicate key value/i;

describe('additive migration constraints (real isolated database)', () => {
  let out: Outcomes;

  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env: testEnv(), stdio: 'pipe' });
    const stdout = execFileSync(process.execPath, ['-e', SCRIPT], {
      cwd: apiDir,
      env: testEnv(),
      encoding: 'utf8',
    });
    out = JSON.parse(stdout.split('RESULT ')[1]) as Outcomes;
  });

  it('leaves no row behind: the scenario ran in a transaction that was rolled back', () => {
    expect(out.residue).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  describe('Record soft lock (GSX-30)', () => {
    it('a record starts unlocked and holds an editor and an expiry', () => {
      expect(out.lockDefaultsNull).toEqual([null, null]);
      expect(out.lockStored).toEqual([true, true]);
    });

    it('is indexed on (lockedBy, lockedUntil)', () => {
      expect(out.lockIndex).toBe(1);
    });

    it('a statement written before the migration (no lock columns) still inserts', () => {
      expect(out.lockOldCodeInsert).toBe('ok');
    });
  });

  describe('RecordEditionCopy (GSX-27)', () => {
    it('starts as a draft, version 1, with no copy text, publish time or deletion', () => {
      expect(out.copyDefaults).toEqual(['draft', 1, null, null, null]);
    });

    it('refuses a second copy of one record for one edition', () => {
      expect(out.copyDuplicate).toMatch(unique);
    });

    it('allows one copy per edition and per record', () => {
      expect(out.copyOtherEdition).toBe('ok');
      expect(out.copyOtherRecord).toBe('ok');
    });

    it('refuses an unknown record or edition', () => {
      expect(out.copyUnknownRecord).toMatch(foreignKey);
      expect(out.copyUnknownEdition).toMatch(foreignKey);
    });

    it('accepts only draft, approved, published and withdrawn as status', () => {
      expect(out.copyBadStatus).toMatch(/invalid input value for enum/);
    });

    it('does not let a record with copies be removed', () => {
      expect(out.copyRecordDeleteBlocked).toMatch(/foreign key constraint/i);
    });

    it('withdrawn is a status, not a deletion, and keeps the pair', () => {
      const [deletedAt, again] = out.copyWithdrawnKeepsPair as [unknown, string];
      expect(deletedAt).toBeNull();
      expect(again).toMatch(unique);
    });

    it('a soft-deleted copy still holds its pair and is reactivated, not duplicated', () => {
      expect(out.copyDeletedHoldsPair).toMatch(unique);
      expect(out.copyReactivated).toEqual([null, 'draft', 1]);
    });
  });

  describe('RecordCity (GSX-26)', () => {
    it('defaults isPrimary to false and deletedAt to null, and stores a primary city', () => {
      expect(out.cityDefaults).toEqual([false, null]);
      expect(out.cityPrimaryStored).toBe(true);
    });

    it('refuses the same city twice for one record, allows a second city', () => {
      expect(out.cityDuplicate).toMatch(unique);
      expect(out.citySecondCity).toBe('ok');
    });

    it('refuses an unknown city', () => {
      expect(out.cityUnknownCity).toMatch(foreignKey);
    });

    it('a soft-deleted link still holds its pair and is reactivated, not duplicated', () => {
      expect(out.cityDeletedHoldsPair).toMatch(unique);
      expect(out.cityReactivated).toEqual([null, 1]);
    });
  });

  describe('ChecklistItem and ChecklistTick (GSX-29)', () => {
    it('keeps a checklist key unique within a city, not across cities', () => {
      expect(out.itemDuplicate).toMatch(unique);
      expect(out.itemSameKeyOtherCity).toBe('ok');
    });

    it('accepts only daily and weekly, and a known city', () => {
      expect(out.itemBadFrequency).toMatch(/invalid input value for enum/);
      expect(out.itemUnknownCity).toMatch(foreignKey);
    });

    it('soft-deletes an item', () => {
      expect(out.itemSoftDelete).toBe('ok');
    });

    it('refuses a second tick for one item and IST day, allows the next day', () => {
      expect(out.tickDuplicateDay).toMatch(unique);
      expect(out.tickNextDay).toBe('ok');
    });

    it('stores the day as a calendar date (no time, so no UTC/IST shift on read)', () => {
      expect(out.tickColumnType).toBe('date');
    });

    it('refuses a tick for an unknown item', () => {
      expect(out.tickUnknownItem).toMatch(foreignKey);
    });

    it('is append-only: a tick cannot be changed or removed, and an item with ticks stays', () => {
      expect(out.tickUpdate).toMatch(/ChecklistTick is append-only/);
      expect(out.tickDelete).toMatch(/ChecklistTick is append-only/);
      expect(out.tickItemDeleteBlocked).toMatch(/foreign key constraint/i);
    });

    it('cannot be truncated, directly or through ChecklistItem CASCADE, and keeps its rows', () => {
      expect(out.tickTruncate).toMatch(/ChecklistTick is append-only/);
      expect(out.tickTruncateCascadeFromItem).toMatch(/ChecklistTick is append-only/);
      expect(out.tickTruncateBoth).toMatch(/ChecklistTick is append-only/);
      expect(out.tickRowsSurviveTruncate).toEqual([2, 2]);
    });
  });

  describe('HealthAlert (GSX-39)', () => {
    it('has the two partial unique indexes', () => {
      expect(out.indexes).toEqual([
        'HealthAlert_one_unresolved_per_kind_source',
        'HealthAlert_one_unresolved_per_kind_system',
      ]);
    });

    it('starts open with one occurrence, empty details and no acknowledgement, resolution or deletion', () => {
      expect(out.alertDefaults).toEqual(['open', 1, {}, null, null, null]);
    });

    it('refuses a second unresolved alert of one kind for one source', () => {
      expect(out.alertDuplicateOpen).toMatch(uniqueIndex);
    });

    it('allows another source, and another kind, for the same source', () => {
      expect(out.alertOtherSource).toBe('ok');
      expect(out.alertOtherKind).toBe('ok');
    });

    it('applies one-per-kind to alerts with no source (NULL is not "distinct")', () => {
      expect(out.alertDuplicateGlobal).toMatch(uniqueIndex);
      expect(out.alertOtherGlobalKind).toBe('ok');
    });

    it('lets a system alert and a source alert of the same kind coexist', () => {
      expect(out.alertGlobalBesideSource).toBeNull();
    });

    it('treats a source whose id is the nil uuid as a real source, beside a system alert of the same kind', () => {
      expect(out.alertNilSourceBesideGlobal).toEqual([
        '00000000-0000-0000-0000-000000000000',
        null,
      ]);
      expect(out.alertNilSourceDuplicate).toMatch(uniqueIndex);
      expect(out.alertNilGlobalDuplicate).toMatch(uniqueIndex);
    });

    it('treats an acknowledged alert as still unresolved, for a source and for the system', () => {
      expect(out.alertDuplicateWhileAcknowledged).toMatch(uniqueIndex);
      expect(out.alertGlobalDuplicateWhileAcknowledged).toMatch(uniqueIndex);
    });

    it('lets a new alert open once the old one is resolved, and keeps any number of resolved ones', () => {
      expect(out.alertAfterResolved).toBe('ok');
      expect(out.alertGlobalAfterResolved).toBe('ok');
      expect(out.alertManyResolved).toBe('ok');
    });

    it('a soft-deleted unresolved alert holds its slot until it is resolved', () => {
      expect(out.alertDeletedHoldsSlot).toMatch(uniqueIndex);
      expect(out.alertDeletedThenResolved).toBe('ok');
    });

    it('refuses fewer than one occurrence, an unknown kind and an unknown source', () => {
      expect(out.alertZeroOccurrences).toMatch(
        /HealthAlert_occurrences_positive|check constraint/i,
      );
      expect(out.alertBadKind).toMatch(/invalid input value for enum/);
      expect(out.alertUnknownSource).toMatch(foreignKey);
    });

    it('does not let a source with alerts be removed (the alert is not silently re-pointed)', () => {
      expect(out.alertSourceDeleteBlocked).toMatch(/foreign key constraint/i);
    });
  });
});
