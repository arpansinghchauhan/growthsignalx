import { execFileSync, execSync } from 'node:child_process';
import { apiDir, testEnv as baseEnv } from './test-env';

const testEnv = () => baseEnv({ SESSION_SECRET: 'a'.repeat(40) });

/**
 * Runs the real fetch service on the real database and a real storage folder, in a child process:
 * Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). The adapter is scripted, so no
 * site is called.
 */
const SCRIPT = `
const { mkdtempSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { EventEmitter2 } = require('@nestjs/event-emitter');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { createStorageService } = require('./dist/core/storage/storage.module');
const { RequestContextService } = require('./dist/core/context/request-context.service');
const { AdapterRegistry } = require('./dist/modules/collection/adapters/adapter-registry');
const { SourceRepository } = require('./dist/modules/collection/repositories/source.repository');
const { DocumentRepository } = require('./dist/modules/collection/repositories/document.repository');
const { FetchRunRepository } = require('./dist/modules/collection/repositories/fetch-run.repository');
const { ArchiveService } = require('./dist/modules/collection/services/archive.service');
const { FetchService } = require('./dist/modules/collection/services/fetch.service');
const { FetchError } = require('./dist/modules/collection/http/fetch-error');

const KEY = 'int_fetch_probe';
(async () => {
  const prisma = new PrismaService({ databaseUrl: process.env.DATABASE_URL });
  const context = new RequestContextService();
  const dir = mkdtempSync(join(tmpdir(), 'gsx-fetch-'));
  const storage = createStorageService({ driver: 'local', localDir: dir, publicUrl: 'http://x', serveFiles: false });
  const events = new EventEmitter2();
  const archived = [];
  events.on('collection.document.archived', (e) => archived.push(e.documentId));
  const failed = [];
  events.on('collection.fetchRun.failed', (e) => failed.push(e.errorKind));

  const data = { name: 'Probe', category: 'test', tier: 'D', priority: 'later', method: 'html_list',
    url: 'https://example.invalid/', status: 'active', consecutiveFailures: 0, deletedAt: null };
  const source = await prisma.source.upsert({ where: { key: KEY }, create: { key: KEY, ...data }, update: data });
  await prisma.document.deleteMany({ where: { sourceId: source.id } });
  const runsBefore = await prisma.fetchRun.count({ where: { sourceId: source.id } });

  const adapter = {
    key: KEY,
    mode: 'ok',
    async listItems() {
      if (this.mode === 'tls') throw new FetchError('tls', 'TLS verification failed (CERT_HAS_EXPIRED)');
      return [
        { title: 'Notice A', url: 'https://example.invalid/a.pdf', listedDate: '2026-12-10', extra: { visibleUpto: '2026-12-31' } },
        { title: 'Notice B', url: 'https://example.invalid/b.pdf' },
      ];
    },
    async fetchItem(_c, item) {
      return { body: Buffer.from('bytes of ' + item.url), mimeType: 'application/pdf' };
    },
  };
  const documents = new DocumentRepository(prisma);
  const service = new FetchService(
    new SourceRepository(prisma, context), documents, new FetchRunRepository(prisma),
    new AdapterRegistry([adapter]), new ArchiveService(documents, storage, events),
    { get: async () => { throw new Error('no network in tests'); } }, events, context,
  );
  const run = (trigger) => context.run({ requestId: 'int-job' }, () => service.run({ sourceKey: KEY, trigger }));

  const first = await run('scheduled');
  const second = await run('scheduled');
  const docs = await prisma.document.findMany({ where: { sourceId: source.id }, orderBy: { originUrl: 'asc' } });
  const files = docs.map((d) => createHash('sha256').update(readFileSync(join(dir, d.storageKey))).digest('hex') === d.sha256);
  const afterOk = await prisma.source.findUnique({ where: { key: KEY } });

  adapter.mode = 'tls';
  await run('scheduled');
  const afterTls = await prisma.source.findUnique({ where: { key: KEY } });
  const skipped = await run('scheduled');
  adapter.mode = 'ok';
  const revived = await run('manual');
  const afterManual = await prisma.source.findUnique({ where: { key: KEY } });

  const runs = await prisma.fetchRun.findMany({ where: { sourceId: source.id }, orderBy: { startedAt: 'asc' } });
  let appendOnly = 'allowed';
  try { await prisma.fetchRun.update({ where: { id: runs[0].id }, data: { error: 'x' } }); } catch (e) { appendOnly = 'refused'; }

  console.log(JSON.stringify({
    first: first.itemsNew, second: second.itemsNew, docCount: docs.length, filesMatch: files,
    extra: docs[0].listingExtra, listedDate: docs[0].listedDate.toISOString().slice(0, 10),
    keys: docs.map((d) => d.storageKey.replace(/[0-9a-f]{64}/, 'SHA')), archived: archived.length, failed,
    statusAfterOk: afterOk.status, statusAfterTls: afterTls.status, skipped: skipped.reason,
    revived: revived.error === null, statusAfterManual: afterManual.status, failuresAfterManual: afterManual.consecutiveFailures,
    newRuns: runs.length - runsBefore, runKinds: runs.slice(runsBefore).map((r) => r.errorKind), jobId: runs[runs.length - 1].jobId, appendOnly,
  }));
  await prisma.$disconnect();
})().catch((error) => { console.error(String(error.stack ?? error)); process.exit(1); });
`;

describe('fetch job on the real database', () => {
  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env: testEnv(), stdio: 'pipe' });
  });

  it('archives once, never twice, records every run, and marks and revives the source', () => {
    const out = execFileSync(process.execPath, ['-e', SCRIPT], {
      cwd: apiDir,
      env: testEnv(),
      encoding: 'utf8',
    });
    const result = JSON.parse(out.trim().split('\n').pop()!);
    expect(result).toMatchObject({
      first: 2,
      second: 0,
      docCount: 2,
      filesMatch: [true, true],
      extra: { visibleUpto: '2026-12-31' },
      listedDate: '2026-12-10',
      archived: 2,
      failed: ['tls'],
      statusAfterOk: 'active',
      statusAfterTls: 'unavailable',
      skipped: 'unavailable',
      revived: true,
      statusAfterManual: 'active',
      failuresAfterManual: 0,
      newRuns: 4,
      runKinds: [null, null, 'tls', null],
      jobId: 'int-job',
      appendOnly: 'refused',
    });
    expect(result.keys[0]).toMatch(/^documents\/int_fetch_probe\/\d{4}\/\d{2}\/SHA\.pdf$/);
  });
});
