import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

/** Runs in a child process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). */
const PROBE = `
const { randomUUID } = require('node:crypto');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { EditionReviewRepository } = require('./dist/modules/review/repositories/edition-review.repository');

(async () => {
  const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL });
  const repo = new EditionReviewRepository(prisma);
  const run = randomUUID().slice(0, 8);
  const edition = async (slug, status) => (await prisma.edition.create({ data: { slug: slug + '-' + run, name: slug,
    nameLatin: slug, domains: [slug + run + '.example'], defaultLanguage: 'hi', languages: ['hi'], theme: 't',
    tagline: 't', footerLine: 'f', parentLine: 'p', voice: 'v', contentTypeWeights: {}, bannedWords: [], status } })).id;
  const jb = await edition('jb', 'live');
  const gsx = await edition('gsx', 'planned');
  const make = async (name, data = {}) => (await prisma.record.create({ data: { slug: name + '-' + run,
    contentType: 'deadline', pillar: 'opportunity', scope: 'national', titleHi: name, tags: [], suggestedAudiences: [],
    suggestedAreas: [], lifecycle: 'in_review', piiCheckedAt: new Date(), piiCheckedVersion: 1,
    hasPersonalDataRisk: true, ...data } })).id;
  const id = await make('copies');
  const [first, second] = [randomUUID(), randomUUID()];
  const request = (userId, recordId = id, seen) => { const now = new Date();
    return { recordId, userId, now, until: new Date(now.getTime() + 1800000), seen }; };

  // Saving a copy creates it, then goes back to draft with a moved version.
  const created = await repo.saveCopy(request(first), jb, 'hi', { title: 'T', fits: true });
  const copy1 = await prisma.recordEditionCopy.findUnique({ where: { recordId_editionId: { recordId: id, editionId: jb } } });
  const seen = { recordVersion: 1, copyVersion: copy1.version };
  const approved = await repo.setCopyStatus(request(first), jb, seen, 'draft', 'approved');
  const again = await repo.setCopyStatus(request(first), jb, seen, 'draft', 'approved');
  const edited = await repo.saveCopy(request(first), jb, 'hi', { summary: 'S' });
  const copy2 = await prisma.recordEditionCopy.findUnique({ where: { recordId_editionId: { recordId: id, editionId: jb } } });
  // Another editor holds no lock: both writes are refused while the first holds it.
  const blockedSave = await repo.saveCopy(request(second), jb, 'hi', { title: 'X' });
  const blockedStatus = await repo.setCopyStatus(request(second), jb, { recordVersion: 1, copyVersion: copy2.version }, 'draft', 'approved');
  // A record that moved since the gate was read is stale, even for the lock holder.
  await prisma.record.update({ where: { id }, data: { version: { increment: 1 } } });
  const staleRecord = await repo.setCopyStatus(request(first), jb, { recordVersion: 1, copyVersion: copy2.version }, 'draft', 'approved');
  await prisma.record.update({ where: { id }, data: { version: 1 } });
  // A copy edited after the gate was read is stale too.
  const staleCopy = await repo.setCopyStatus(request(first), jb, { recordVersion: 1, copyVersion: copy2.version - 1 }, 'draft', 'approved');
  // The other edition's copy is untouched by all of this.
  await repo.saveCopy(request(first), gsx, 'en', { title: 'G' });
  const gsxCopy = await prisma.recordEditionCopy.findUnique({ where: { recordId_editionId: { recordId: id, editionId: gsx } } });
  // A published copy is never edited here.
  await prisma.recordEditionCopy.update({ where: { recordId_editionId: { recordId: id, editionId: gsx } }, data: { status: 'published' } });
  const published = await repo.saveCopy(request(first), gsx, 'en', { title: 'Changed' });
  const gsxAfter = await prisma.recordEditionCopy.findUnique({ where: { recordId_editionId: { recordId: id, editionId: gsx } } });
  // A soft-deleted copy keeps its unique pair and is reactivated by an edit.
  await prisma.recordEditionCopy.update({ where: { recordId_editionId: { recordId: id, editionId: jb } }, data: { deletedAt: new Date() } });
  const hidden = (await repo.copies(id)).map((c) => c.editionId).sort();
  const reactivated = await repo.saveCopy(request(first), jb, 'hi', { title: 'Back' });
  const listed = (await repo.copies(id)).map((c) => c.editionId).sort();

  // Clearing a personal-data finding: only a finished check at the same version.
  const pii = await make('pii');
  const cleared = await repo.clearPersonalDataRisk(request(first, pii), 1);
  const after = await prisma.record.findUnique({ where: { id: pii } });
  const none = await repo.clearPersonalDataRisk(request(first, pii), 1);
  const pending = await make('pending', { piiCheckedAt: null, piiCheckedVersion: null });
  const pendingResult = await repo.clearPersonalDataRisk(request(first, pending), 1);
  const staleCert = await make('stale', { version: 2 });
  const staleResult = await repo.clearPersonalDataRisk(request(first, staleCert), 2);
  const gate = await repo.gateRecord(id);
  const missing = await repo.gateRecord(randomUUID());

  console.log(JSON.stringify({
    created, approved, again, edited, blockedSave, blockedStatus, staleRecord, staleCopy, published, reactivated,
    copy1: [copy1.status, copy1.version, copy1.language], copy2: [copy2.status, copy2.version, copy2.summary],
    gsx: [gsxCopy.language, gsxCopy.status], gsxAfter: [gsxAfter.status, gsxAfter.title],
    hidden: hidden.length, listed: listed.length, editions: (await repo.listEditions()).length >= 2,
    cleared, none, pendingResult, staleResult, risk: after.hasPersonalDataRisk,
    pendingRisk: (await prisma.record.findUnique({ where: { id: pending } })).hasPersonalDataRisk,
    gateKeys: Object.keys(gate).sort(), missing,
  }));
  await prisma.$disconnect();
})().catch((error) => { console.error(String(error.stack ?? error)); process.exit(1); });
`;

describe('edition copies and the personal-data clear on a real database (Feature005 §§5, 6)', () => {
  let out: Record<string, unknown>;

  beforeAll(() => {
    const env = testEnv();
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env, stdio: 'pipe' });
    const printed = execFileSync(process.execPath, ['-e', PROBE], { cwd: apiDir, env }).toString();
    out = JSON.parse(printed.trim().split('\n').pop()!);
  }, 120_000);

  it('creates a copy in the edition language and moves it draft → approved once', () => {
    expect(out.created).toBe('ok');
    expect(out.copy1).toEqual(['draft', 1, 'hi']);
    expect(out.approved).toBe('ok');
    expect(out.again).toBe('stale');
  });

  it('sends an approved copy back to draft when it is edited, and moves its version', () => {
    expect(out.edited).toBe('ok');
    expect(out.copy2).toEqual(['draft', 2, 'S']);
  });

  it('refuses a second editor while the first holds the lock', () => {
    expect(out.blockedSave).toBe('refused');
    expect(out.blockedStatus).toBe('refused');
  });

  it('refuses an approval when the record or the copy moved after the gate was read', () => {
    expect(out.staleRecord).toBe('stale');
    expect(out.staleCopy).toBe('stale');
  });

  it("keeps one edition's copy separate from the other's and never edits a published copy", () => {
    expect(out.gsx).toEqual(['en', 'draft']);
    expect(out.published).toBe('published');
    expect(out.gsxAfter).toEqual(['published', 'G']);
  });

  it('hides a soft-deleted copy and reactivates it on the next edit', () => {
    expect(out.hidden).toBe(1);
    expect(out.reactivated).toBe('ok');
    expect(out.listed).toBe(2);
    expect(out.editions).toBe(true);
  });

  it('clears a finished finding once, and never a pending or stale check', () => {
    expect(out.cleared).toBe('ok');
    expect(out.risk).toBe(false);
    expect(out.none).toBe('stale');
    expect(out.pendingResult).toBe('stale');
    expect(out.pendingRisk).toBe(true);
    expect(out.staleResult).toBe('stale');
  });

  it('reads the data the gate needs and nothing for a missing record', () => {
    expect(out.gateKeys).toEqual(
      expect.arrayContaining(['evidence', 'sources', 'tags', 'version', 'piiCheckedAt']),
    );
    expect(out.missing).toBeNull();
  });
});
