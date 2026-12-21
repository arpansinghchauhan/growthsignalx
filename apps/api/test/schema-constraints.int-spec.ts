import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

/**
 * The constraints of the additive migration 20261221000000_edition_copy_city_checklist_lock_health
 * (RecordEditionCopy, RecordCity, ChecklistItem/ChecklistTick, Record soft lock, HealthAlert),
 * checked against the real isolated test database with synthetic rows only. No feature code runs:
 * each scenario is a raw insert or update and the test reads which constraint answered.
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

/** What a statement did: 'ok', or the first words of the error that refused it. */
async function outcome(fn) {
  try { await fn(); return 'ok'; } catch (error) {
    const text = String((error && error.message) || error);
    const code = error && error.code ? error.code + ' ' : '';
    return code + text.split('\\n').filter(Boolean).pop().slice(0, 160);
  }
}

const city = (slug) => ({ slug, nameHi: 'टेस्ट', nameEn: 'Test', stateCode: 'UP', centreLat: 26.4, centreLng: 80.3, status: 'coming_soon', promiseLineHi: 'टेस्ट', sortOrder: 99 });
const edition = (slug) => ({ slug, name: 'टेस्ट', nameLatin: 'Test', domains: [], defaultLanguage: 'hi', languages: ['hi'], theme: 't', tagline: 't', footerLine: 't', parentLine: 't', voice: 't', contentTypeWeights: {}, bannedWords: [], status: 'planned' });
const record = (slug) => ({ slug, contentType: 'benefit', pillar: 'money_benefit', scope: 'city', titleHi: 'टेस्ट', tags: [], suggestedAudiences: [], suggestedAreas: [] });

(async () => {
  // The ticks of an earlier run cannot be deleted (append-only), so the checklist tables are
  // emptied by TRUNCATE, which the trigger leaves open. Nothing else reads them yet.
  await prisma.$executeRawUnsafe('TRUNCATE "ChecklistTick", "ChecklistItem" CASCADE');

  const c1 = await prisma.city.create({ data: city('zz-schema-a-' + sfx) });
  const c2 = await prisma.city.create({ data: city('zz-schema-b-' + sfx) });
  const e1 = await prisma.edition.create({ data: edition('zz-schema-a-' + sfx) });
  const e2 = await prisma.edition.create({ data: edition('zz-schema-b-' + sfx) });
  const r1 = await prisma.record.create({ data: record('zz-schema-a-' + sfx) });
  const r2 = await prisma.record.create({ data: record('zz-schema-b-' + sfx) });
  const src = await prisma.source.create({ data: { key: 'zz_schema_' + sfx, name: 'x', category: 'x', tier: 'A', priority: 'daily', method: 'manual' } });
  const src2 = await prisma.source.create({ data: { key: 'zz_schema2_' + sfx, name: 'x', category: 'x', tier: 'A', priority: 'daily', method: 'manual' } });
  const nil = '00000000-0000-0000-0000-000000000000';
  const user = randomUUID();

  // --- Record soft lock (GSX-30)
  out.lockDefaultsNull = [r1.lockedBy, r1.lockedUntil];
  const until = new Date(Date.now() + 30 * 60 * 1000);
  await prisma.record.update({ where: { id: r1.id }, data: { lockedBy: user, lockedUntil: until } });
  const locked = await prisma.record.findUnique({ where: { id: r1.id } });
  out.lockStored = [locked.lockedBy === user, locked.lockedUntil.getTime() === until.getTime()];
  out.lockIndex = (await prisma.$queryRawUnsafe("SELECT indexdef FROM pg_indexes WHERE tablename = 'Record' AND indexname = 'Record_lockedBy_lockedUntil_idx'")).length;
  out.lockOldCodeInsert = await outcome(() => prisma.$executeRawUnsafe(
    'INSERT INTO "Record" (id, slug, "contentType", pillar, scope, "titleHi", tags, "suggestedAudiences", "suggestedAreas", "updatedAt") VALUES (gen_random_uuid(), $1, \\'benefit\\', \\'money_benefit\\', \\'city\\', \\'x\\', \\'{}\\', \\'{}\\', \\'{}\\', now())', 'zz-schema-old-' + sfx));

  // --- RecordEditionCopy (GSX-27)
  const copy = (recordId, editionId, extra) => prisma.recordEditionCopy.create({ data: { recordId, editionId, fits: true, language: 'hi', ...extra } });
  const first = await copy(r1.id, e1.id);
  out.copyDefaults = [first.status, first.version, first.title, first.publishedAt];
  out.copyDuplicate = await outcome(() => copy(r1.id, e1.id));
  out.copyOtherEdition = await outcome(() => copy(r1.id, e2.id, { fits: false, fitReason: 'not relevant' }));
  out.copyOtherRecord = await outcome(() => copy(r2.id, e1.id));
  out.copyUnknownRecord = await outcome(() => copy(randomUUID(), e1.id));
  out.copyUnknownEdition = await outcome(() => copy(r1.id, randomUUID()));
  out.copyBadStatus = await outcome(() => prisma.$executeRawUnsafe('UPDATE "RecordEditionCopy" SET status = \\'live\\' WHERE id = $1::uuid', first.id));
  out.copyRecordDeleteBlocked = await outcome(() => prisma.$executeRawUnsafe('DELETE FROM "Record" WHERE id = $1::uuid', r1.id));

  // --- RecordCity (GSX-26)
  const rc = (recordId, cityId, extra) => prisma.recordCity.create({ data: { recordId, cityId, ...extra } });
  const primary = await rc(r1.id, c1.id, { isPrimary: true });
  out.cityDefaultPrimary = (await rc(r2.id, c1.id)).isPrimary;
  out.cityDuplicate = await outcome(() => rc(r1.id, c1.id));
  out.citySecondCity = await outcome(() => rc(r1.id, c2.id));
  out.cityUnknownCity = await outcome(() => rc(r1.id, randomUUID()));
  out.cityPrimaryStored = primary.isPrimary;

  // --- ChecklistItem and ChecklistTick (GSX-29)
  const item = (cityId, key, extra) => prisma.checklistItem.create({ data: { cityId, key, labelHi: 'क', labelEn: 'k', frequency: 'daily', sortOrder: 1, ...extra } });
  const i1 = await item(c1.id, 'kda_home');
  out.itemDuplicate = await outcome(() => item(c1.id, 'kda_home'));
  out.itemSameKeyOtherCity = await outcome(() => item(c2.id, 'kda_home'));
  out.itemBadFrequency = await outcome(() => prisma.$executeRawUnsafe('UPDATE "ChecklistItem" SET frequency = \\'monthly\\' WHERE id = $1::uuid', i1.id));
  out.itemUnknownCity = await outcome(() => item(randomUUID(), 'x'));
  const tick = (itemId, date, extra) => prisma.checklistTick.create({ data: { itemId, date: new Date(date), tickedBy: user, ...extra } });
  await tick(i1.id, '2026-12-22');
  out.tickDuplicateDay = await outcome(() => tick(i1.id, '2026-12-22', { note: 'again' }));
  out.tickNextDay = await outcome(() => tick(i1.id, '2026-12-23'));
  // 20:00 UTC on 21 Dec is 01:30 IST on 22 Dec: the IST day is what the column holds, and a date has no time.
  out.tickColumnType = (await prisma.$queryRawUnsafe("SELECT data_type FROM information_schema.columns WHERE table_name = 'ChecklistTick' AND column_name = 'date'"))[0].data_type;
  out.tickUnknownItem = await outcome(() => tick(randomUUID(), '2026-12-22'));
  out.tickUpdate = await outcome(() => prisma.$executeRawUnsafe('UPDATE "ChecklistTick" SET note = \\'edited\\' WHERE "itemId" = $1::uuid', i1.id));
  out.tickDelete = await outcome(() => prisma.$executeRawUnsafe('DELETE FROM "ChecklistTick" WHERE "itemId" = $1::uuid', i1.id));
  out.tickItemDeleteBlocked = await outcome(() => prisma.$executeRawUnsafe('DELETE FROM "ChecklistItem" WHERE id = $1::uuid', i1.id));

  // --- HealthAlert (GSX-39)
  const alert = (kind, sourceId, extra) => prisma.healthAlert.create({ data: { kind, severity: 'warning', sourceId, message: 'm', ...extra } });
  const a1 = await alert('source_failing', src.id);
  out.alertDefaults = [a1.status, a1.occurrences, a1.details, a1.acknowledgedAt, a1.resolvedAt];
  out.alertDuplicateOpen = await outcome(() => alert('source_failing', src.id));
  out.alertOtherSource = await outcome(() => alert('source_failing', src2.id));
  out.alertOtherKind = await outcome(() => alert('source_stale', src.id));
  await alert('queue_backlog', null);
  out.alertDuplicateGlobal = await outcome(() => alert('queue_backlog', null));
  out.alertOtherGlobalKind = await outcome(() => alert('ai_failures', null));
  await prisma.healthAlert.update({ where: { id: a1.id }, data: { status: 'acknowledged', acknowledgedBy: user, acknowledgedAt: new Date() } });
  out.alertDuplicateWhileAcknowledged = await outcome(() => alert('source_failing', src.id));
  await prisma.healthAlert.update({ where: { id: a1.id }, data: { status: 'resolved', resolvedAt: new Date() } });
  out.alertAfterResolved = await outcome(() => alert('source_failing', src.id));
  out.alertSecondResolvedAllowed = await outcome(async () => {
    const x = await alert('source_tls', src.id, { severity: 'critical' });
    await prisma.healthAlert.update({ where: { id: x.id }, data: { status: 'resolved', resolvedAt: new Date() } });
    const y = await alert('source_tls', src.id, { severity: 'critical' });
    await prisma.healthAlert.update({ where: { id: y.id }, data: { status: 'resolved', resolvedAt: new Date() } });
  });
  out.alertZeroOccurrences = await outcome(() => alert('review_backlog', null, { occurrences: 0 }));
  out.alertBadKind = await outcome(() => prisma.$executeRawUnsafe('UPDATE "HealthAlert" SET kind = \\'nonsense\\' WHERE id = $1::uuid', a1.id));
  out.alertUnknownSource = await outcome(() => alert('source_blocked', randomUUID()));
  out.alertSourceDeleteBlocked = await outcome(() => prisma.$executeRawUnsafe('DELETE FROM "Source" WHERE id = $1::uuid', src.id));
  out.alertNilSentinelUnused = await prisma.healthAlert.count({ where: { sourceId: nil } });

  // --- clean up what a row delete can remove (ticks and their items stay until the next TRUNCATE)
  await prisma.$executeRawUnsafe('TRUNCATE "ChecklistTick", "ChecklistItem" CASCADE');
  await prisma.healthAlert.deleteMany({ where: { OR: [{ sourceId: { in: [src.id, src2.id] } }, { sourceId: null, message: 'm' }] } });
  await prisma.recordCity.deleteMany({ where: { recordId: { in: [r1.id, r2.id] } } });
  await prisma.recordEditionCopy.deleteMany({ where: { recordId: { in: [r1.id, r2.id] } } });
  await prisma.source.deleteMany({ where: { id: { in: [src.id, src2.id] } } });
  await prisma.$executeRawUnsafe('DELETE FROM "Record" WHERE slug LIKE $1', '%' + sfx);
  await prisma.edition.deleteMany({ where: { id: { in: [e1.id, e2.id] } } });
  await prisma.city.deleteMany({ where: { id: { in: [c1.id, c2.id] } } });
  console.log('RESULT ' + JSON.stringify(out));
  await prisma.$disconnect();
})().catch(async (error) => { console.error(String((error && error.stack) || error)); await prisma.$disconnect(); process.exit(1); });
`;

type Outcomes = Record<string, unknown>;

const unique = /P2002 Unique constraint failed/;
const foreignKey = /P2003 Foreign key constraint/;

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
    it('starts as a draft, version 1, with no copy text and no publish time', () => {
      expect(out.copyDefaults).toEqual(['draft', 1, null, null]);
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
  });

  describe('RecordCity (GSX-26)', () => {
    it('defaults isPrimary to false and stores a primary city', () => {
      expect(out.cityDefaultPrimary).toBe(false);
      expect(out.cityPrimaryStored).toBe(true);
    });

    it('refuses the same city twice for one record, allows a second city', () => {
      expect(out.cityDuplicate).toMatch(unique);
      expect(out.citySecondCity).toBe('ok');
    });

    it('refuses an unknown city', () => {
      expect(out.cityUnknownCity).toMatch(foreignKey);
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
  });

  describe('HealthAlert (GSX-39)', () => {
    it('starts open with one occurrence, empty details and no acknowledgement or resolution', () => {
      expect(out.alertDefaults).toEqual(['open', 1, {}, null, null]);
    });

    it('refuses a second unresolved alert of one kind for one source', () => {
      expect(out.alertDuplicateOpen).toMatch(/Unique constraint failed/);
    });

    it('allows another source, and another kind, for the same source', () => {
      expect(out.alertOtherSource).toBe('ok');
      expect(out.alertOtherKind).toBe('ok');
    });

    it('applies the same rule to alerts with no source (NULL is not "distinct")', () => {
      expect(out.alertDuplicateGlobal).toMatch(/Unique constraint failed/);
      expect(out.alertOtherGlobalKind).toBe('ok');
    });

    it('treats an acknowledged alert as still unresolved', () => {
      expect(out.alertDuplicateWhileAcknowledged).toMatch(/Unique constraint failed/);
    });

    it('lets a new alert open once the old one is resolved, and keeps any number of resolved ones', () => {
      expect(out.alertAfterResolved).toBe('ok');
      expect(out.alertSecondResolvedAllowed).toBe('ok');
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
      expect(out.alertNilSentinelUnused).toBe(0);
    });
  });
});
