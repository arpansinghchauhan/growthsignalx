import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

/** Runs in a child process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). */
const PROBE = `
const { randomUUID } = require('node:crypto');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { ReviewRepository } = require('./dist/modules/review/repositories/review.repository');
const { RecordPipelineRepository } = require('./dist/modules/processing/repositories/record-pipeline.repository');

(async () => {
  const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL });
  const repo = new ReviewRepository(prisma);
  const run = randomUUID().slice(0, 8);
  const city = async (name) => (await prisma.city.create({ data: { slug: name + '-' + run, nameHi: name,
    nameEn: name, stateCode: 'UP', status: 'live', centreLat: 26.4, centreLng: 80.3, promiseLineHi: name, sortOrder: 9 } })).id;
  const mine = await city('mine');
  const other = await city('other');
  const sourceData = { name: 'Review probe', category: 'test', tier: 'A', priority: 'later', method: 'manual' };
  const source = await prisma.source.create({ data: { ...sourceData, key: 'int_review_' + run, cityId: mine } });
  const doc = await prisma.document.create({ data: { sourceId: source.id, originUrl: 'https://example.invalid/' + run,
    fetchedAt: new Date(), sha256: run, mimeType: 'application/pdf', storageKey: 'k/' + run, sizeBytes: 3,
    pageCount: 1, pageImageKeys: ['p/1.png'] } });

  const record = async (name, data = {}) => (await prisma.record.create({ data: { slug: name + '-' + run,
    contentType: 'deadline', pillar: 'opportunity', scope: 'city', titleHi: name, tags: [], suggestedAudiences: [],
    suggestedAreas: [run], piiCheckedAt: new Date(), piiCheckedVersion: 1, ...data } })).id;
  const byRow = await record('byRow', { urgencyLane: 'normal', cities: { create: { cityId: mine } } });
  const bySource = await record('bySource', { urgencyLane: 'fast',
    sources: { create: { sourceId: source.id, documentId: doc.id, tier: 'A', role: 'primary' } } });
  // A RecordCity row outranks the source's city.
  await record('elsewhere', { cities: { create: { cityId: other } },
    sources: { create: { sourceId: source.id, documentId: doc.id, tier: 'A', role: 'primary' } } });
  await record('nowhere');
  const national = await record('national', { scope: 'national', attentionScore: 5 });
  await record('published', { scope: 'national', lifecycle: 'published' });

  const queue = await repo.queue({ visibleCityIds: [mine], area: run, now: new Date(), skip: 0, take: 20 });

  const [first, second] = [randomUUID(), randomUUID()];
  const request = (userId, at = new Date()) => ({ recordId: byRow, userId, now: at, until: new Date(at.getTime() + 1800000) });
  const race = await Promise.all([repo.lock(request(first)), repo.lock(request(second))]);
  const holder = race[0] ? first : second;
  const loser = race[0] ? second : first;
  const edit = { fieldName: 'titleHi', value: 'new title', documentId: doc.id, pageNumber: 1, quote: 'q', column: 'titleHi' };
  const refused = await repo.edit(request(loser), edit);
  const saved = await repo.edit(request(holder), edit);
  const none = await repo.verify(request(holder), 'lastDate', true);
  const verified = await repo.verify(request(holder), 'titleHi', true);
  const after = await repo.find(byRow);
  const stale = await repo.verify({ ...request(holder), seen: new Date(0) }, 'titleHi', false);
  const current = await repo.verify({ ...request(holder), seen: (await repo.find(byRow)).updatedAt }, 'titleHi', true);
  const later = await repo.lock(request(loser, new Date(Date.now() + 3600000)));

  // An opened record is never folded into another one; a model value never replaces an editor's.
  const pipeline = new RecordPipelineRepository(prisma);
  const snap = async (id) => prisma.record.findUnique({ where: { id } });
  const opened = await snap(byRow);
  await prisma.record.update({ where: { id: byRow }, data: { piiCheckedAt: new Date(), piiCheckedVersion: opened.version } });
  let absorbed = true;
  try { await pipeline.mergeDuplicate(await snap(national), { id: byRow, version: opened.version }, false); }
  catch (e) { absorbed = false; }
  // Nor is it merged into.
  let mergedInto = true;
  try { await pipeline.mergeDuplicate(await snap(byRow), { id: bySource, version: 1 }, true); }
  catch (e) { mergedInto = false; }

  console.log(JSON.stringify({
    queue: queue.items.map((r) => r.titleHi), total: queue.total, raceWins: race.filter(Boolean).length,
    refused, saved, none, verified, stale, current, later, absorbed, mergedInto,
    after: { version: after.version, certificate: after.piiCheckedAt, title: after.titleHi, lifecycle: after.lifecycle,
      evidence: after.evidence.map((e) => [e.extractedBy, e.verified]) },
  }));
  await prisma.$disconnect();
})().catch((error) => { console.error(String(error.stack ?? error)); process.exit(1); });
`;

describe('review queue, lock and edit on a real database (Feature005 §5)', () => {
  let out: Record<string, unknown>;

  beforeAll(() => {
    const env = testEnv();
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env, stdio: 'pipe' });
    const printed = execFileSync(process.execPath, ['-e', PROBE], { cwd: apiDir, env }).toString();
    out = JSON.parse(printed.trim().split('\n').pop()!);
  }, 120_000);

  it("limits the queue to the editor's cities plus national records, most urgent first", () => {
    expect(out.queue).toEqual(['bySource', 'byRow', 'national']);
    expect(out.total).toBe(3);
  });

  it('gives the lock to one of two editors who ask at once, and frees it on expiry', () => {
    expect(out).toMatchObject({ raceWins: 1, refused: 'refused', later: true });
  });

  it('saves an edit with a new version and no certificate', () => {
    expect(out).toMatchObject({
      saved: 'ok',
      none: 'no_evidence',
      verified: 'ok',
      stale: 'refused',
      current: 'ok',
      after: {
        version: 2,
        certificate: null,
        title: 'new title',
        lifecycle: 'in_review',
        evidence: [['editor', true]],
      },
    });
  });

  it('protects a review from the duplicate step', () => {
    expect(out).toMatchObject({ absorbed: false, mergedInto: false });
  });
});
