import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

/**
 * The edition-copy write guard on the real (isolated test) database, in a child process: Jest
 * cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). Synthetic data only.
 */
const SCRIPT = `
const { randomUUID } = require('node:crypto');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { EditionCopyRepository } = require('./dist/modules/processing/repositories/edition-copy.repository');

(async () => {
  const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL });
  const repo = new EditionCopyRepository(prisma);
  const slug = 'int-editionize-' + randomUUID().slice(0, 8);
  const edition = await prisma.edition.create({ data: { slug, name: slug, nameLatin: slug, domains: [],
    defaultLanguage: 'en', languages: ['en'], theme: 't', tagline: 't', footerLine: 'f', parentLine: 'p',
    voice: 'v', contentTypeWeights: {}, bannedWords: [], status: 'planned' } });
  const record = await prisma.record.create({ data: { slug, contentType: 'civic_notice', pillar: 'civic',
    scope: 'city', titleHi: 'नमूना', tags: [], suggestedAudiences: [], suggestedAreas: [] } });
  const draft = { editionId: edition.id, fits: true, fitReason: 'r', title: 'first', summary: null,
    whyItMatters: null, whatToDo: null, language: 'en' };
  const save = (title) => repo.saveDraft(record.id, 1, { ...draft, title }).catch((e) => e.name);
  const copy = () => prisma.recordEditionCopy.findUnique({
    where: { recordId_editionId: { recordId: record.id, editionId: edition.id } } });
  const out = {};
  out.uncertified = await save('no');
  await prisma.record.update({ where: { id: record.id }, data: { piiCheckedAt: new Date(), piiCheckedVersion: 1 } });
  out.created = await save('first');
  await prisma.recordEditionCopy.updateMany({ where: { recordId: record.id }, data: { deletedAt: new Date() } });
  out.replaced = await save('second');
  const after = await copy();
  out.after = [after.title, after.version, after.deletedAt];
  out.read = (await repo.findRecord(record.id)).editionCopies.length;
  await prisma.recordEditionCopy.updateMany({ where: { recordId: record.id }, data: { updatedBy: 'editor' } });
  out.edited = await save('third');
  out.kept = (await copy()).title;
  await prisma.recordEditionCopy.deleteMany({ where: { recordId: record.id } });
  await prisma.record.delete({ where: { id: record.id } });
  await prisma.edition.delete({ where: { id: edition.id } });
  await prisma.$disconnect();
  console.log('RESULT ' + JSON.stringify(out));
})().catch((e) => { console.error(e); process.exit(1); });
`;

describe('edition copy writes (real database)', () => {
  beforeAll(() => {
    execSync('pnpm run build', { cwd: apiDir, stdio: 'ignore' });
  }, 180_000);

  it('writes only its own untouched draft of a certified record', () => {
    const output = execFileSync(process.execPath, ['-e', SCRIPT], {
      cwd: apiDir,
      env: testEnv(),
      encoding: 'utf8',
    });
    const line = output.split('\n').find((row) => row.startsWith('RESULT ')) as string;
    expect(JSON.parse(line.slice('RESULT '.length))).toEqual({
      uncertified: 'PipelineStaleError',
      created: true,
      replaced: true,
      after: ['second', 2, null],
      read: 1,
      edited: false,
      kept: 'second',
    });
  }, 60_000);
});
