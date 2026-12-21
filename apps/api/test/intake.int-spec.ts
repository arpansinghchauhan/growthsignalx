import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

/**
 * The real queries behind intake and the checklist (Feature005 §§3-4). Everything runs inside one
 * transaction that is rolled back: a ChecklistTick can never be deleted. Runs in a child process
 * because Jest cannot load Prisma's engine.
 */
const SCRIPT = `
const { randomUUID } = require('node:crypto');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('./dist/core/database/generated/client');
const { ChecklistRepository } = require('./dist/modules/intake/repositories/checklist.repository');
const { IntakeItemRepository } = require('./dist/modules/processing/repositories/intake-item.repository');
const { DocumentRepository } = require('./dist/modules/collection/repositories/document.repository');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const sfx = randomUUID().slice(0, 8);
const out = {};
class Rollback extends Error {}

async function scenario(tx) {
  // applySync opens its own transaction; inside this one its statements simply run in order.
  const db = new Proxy(tx, {
    get: (target, key) => key === '$transaction'
      ? async (steps) => { for (const step of steps) await step; }
      : target[key],
  });
  const city = await tx.city.create({ data: { slug: 't-' + sfx, nameHi: 'टेस्ट', nameEn: 'Test', stateCode: 'UP', centreLat: 26, centreLng: 80, status: 'coming_soon', promiseLineHi: 'टेस्ट', sortOrder: 99 } });
  const line = { cityId: city.id, key: 'k', labelHi: 'क', labelEn: 'K', url: null, sourceKey: null, frequency: 'weekly', sortOrder: 0 };

  const checklist = new ChecklistRepository(db);
  await checklist.applySync({ create: [line], update: [], remove: [] });
  await checklist.applySync({ create: [line], update: [], remove: [] });
  const [item] = await checklist.findLive([city.id]);
  out.created = (await checklist.findLive([city.id])).length;
  await checklist.applySync({ create: [], update: [], remove: [item.id] });
  out.removed = (await checklist.findById(item.id)) === null;
  await checklist.applySync({ create: [], update: [{ ...line, labelEn: 'Back' }], remove: [] });
  out.restored = (await checklist.findById(item.id)).labelEn;

  const who = randomUUID();
  const day = (d) => new Date(d + 'T00:00:00Z');
  await checklist.tick({ itemId: item.id, date: day('2026-12-14'), tickedBy: who, note: null });
  const first = await checklist.tick({ itemId: item.id, date: day('2026-12-21'), tickedBy: who, note: 'a' });
  const second = await checklist.tick({ itemId: item.id, date: day('2026-12-21'), tickedBy: who, note: 'b' });
  out.ticks = [first.created, second.created, second.tick.note];
  const latest = await checklist.latestTicks([item.id]);
  out.latest = latest.map((t) => t.date.toISOString().slice(0, 10));

  const source = await tx.source.create({ data: { key: 't_' + sfx, name: 'x', category: 'x', tier: 'A', priority: 'daily', method: 'manual' } });
  const documents = new DocumentRepository(db);
  const id = randomUUID();
  const doc = { id, sourceId: source.id, originUrl: 'urn:sha256:' + sfx, fetchedAt: new Date(), sha256: sfx, mimeType: 'image/png', storageKey: 'k', sizeBytes: 1, titleRaw: null, listedDate: null, listingExtra: null };
  await documents.createIfNew(doc);
  out.found = (await documents.findByOriginAndSha(doc.originUrl, sfx)).id === id;

  const intake = new IntakeItemRepository(db);
  const submitted = { route: 'photo_upload', sourceId: source.id, documentId: id, submittedBy: who, createdBy: who };
  out.intake = [
    await intake.createSubmitted({ id: randomUUID(), ...submitted }),
    await intake.createSubmitted({ id: randomUUID(), ...submitted }),
  ];
  const bare = randomUUID();
  await intake.createSubmitted({ id: bare, route: 'manual_link', sourceId: source.id, submittedBy: who, createdBy: who });
  const stale = await intake.findStaleNew(new Date(Date.now() + 60000), 100000);
  out.stale = [stale.some((i) => i.documentId === id), stale.some((i) => i.id === bare)];
}

prisma.$transaction(async (tx) => { await scenario(tx); throw new Rollback(); }, { timeout: 60000 })
  .catch((error) => { if (!(error instanceof Rollback)) throw error; })
  .then(() => process.stdout.write(JSON.stringify(out)))
  .finally(() => prisma.$disconnect());
`;

describe('intake and checklist queries', () => {
  const env = testEnv();

  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env, stdio: 'pipe' });
  }, 180_000);

  it('syncs, ticks once a day and keeps undocumented items away from the render sweeper', () => {
    const output = execFileSync(process.execPath, ['-e', SCRIPT], { cwd: apiDir, env });
    expect(JSON.parse(output.toString())).toEqual({
      created: 1,
      removed: true,
      restored: 'Back',
      ticks: [true, false, 'a'],
      latest: ['2026-12-21'],
      found: true,
      intake: [true, false],
      stale: [true, false],
    });
  }, 120_000);
});
