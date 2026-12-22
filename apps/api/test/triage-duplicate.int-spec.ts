import { spawnSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

// GSX-87: a DocumentRenderedEvent that arrives more than once must have one logical effect. Runs in a child
// process because pg-boss is ESM-only. Real: PostgreSQL (the test database), pg-boss, QueueService, the rendered
// listener, TriageService, ExtractService and their repositories. Mocked: the model (MockAiClient, which counts
// calls) and page storage. Synthetic rows only; nothing external is called and no paid API is used.
const script = `
const { loadConfig } = require('./dist/core/config/app-config');
const { findRepoRoot, readEnv } = require('./dist/core/config/env');
const { QueueService } = require('./dist/core/queue/queue.service');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { RequestContextService } = require('./dist/core/context/request-context.service');
const { DocumentRepository } = require('./dist/modules/collection/repositories/document.repository');
const { SourceRepository } = require('./dist/modules/collection/repositories/source.repository');
const { IntakeItemRepository } = require('./dist/modules/processing/repositories/intake-item.repository');
const { RecordRepository } = require('./dist/modules/processing/repositories/record.repository');
const { AiCallService } = require('./dist/modules/processing/ai/ai-call.service');
const { MockAiClient, defaultMockAnswer } = require('./dist/modules/processing/ai/mock-ai-client');
const { TriageService } = require('./dist/modules/processing/services/triage.service');
const { ExtractService } = require('./dist/modules/processing/services/extract.service');
const { TriageJob } = require('./dist/modules/processing/jobs/triage.job');
const { ExtractJob } = require('./dist/modules/processing/jobs/extract.job');
const { DocumentRenderedListener } = require('./dist/modules/processing/listeners/document-rendered.listener');
const { DocumentRenderedEvent } = require('./dist/modules/processing/events/processing-events');
const { EventEmitter2 } = require('@nestjs/event-emitter');
const { randomUUID } = require('node:crypto');

const stamp = Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(250); } return false; };

(async () => {
  const config = loadConfig(readEnv(), findRepoRoot());
  const { PgBoss } = await import('pg-boss');
  const boss = new PgBoss(config.databaseUrl);
  const queue = new QueueService(async () => boss);
  const prisma = new PrismaService({ databaseUrl: config.databaseUrl });
  const names = [];
  const out = {};
  try {
    const intake = new IntakeItemRepository(prisma);
    const documents = new DocumentRepository(prisma);
    const sources = new SourceRepository(prisma, new RequestContextService());
    const records = new RecordRepository(prisma);
    const storage = { get: async () => Buffer.from('png') };
    const calls = { triage: 0, extract: 0 };
    const ai = new AiCallService(new MockAiClient(async (request) => {
      calls[request.task] += 1;
      await sleep(300); // a slow model, so concurrent events overlap with the first call
      return defaultMockAnswer(request);
    }));
    const events = new EventEmitter2();
    const cfg = { processing: { renderMaxPages: 30, modelTriage: 'mock-triage', modelExtract: 'mock-extract' } };

    // The real jobs and services, on queues of their own so nothing else on the database is touched.
    class ExtractProbe extends ExtractJob { name = 'int-test.extract.' + stamp; }
    const extractJob = new ExtractProbe(new ExtractService(intake, documents, sources, records, storage, ai, cfg, events));
    const triage = new TriageService(intake, documents, sources, storage, ai, queue, extractJob, cfg, events);
    class TriageProbe extends TriageJob { name = 'int-test.triage.' + stamp; }
    const triageJob = new TriageProbe(triage);
    names.push(triageJob.name, extractJob.name);
    const listener = new DocumentRenderedListener(queue, triageJob);
    await queue.consume(triageJob);
    await queue.consume(extractJob);

    const source = await prisma.source.upsert({ where: { key: 'int_triage_duplicate' },
      create: { key: 'int_triage_duplicate', name: 'Probe', category: 'test', tier: 'D', priority: 'later', method: 'html_list', url: 'https://example.invalid/', status: 'active', consecutiveFailures: 0 },
      update: {} });
    const makeItem = async (extra = {}) => {
      const sha = randomUUID().replace(/-/g, '');
      const doc = await prisma.document.create({ data: { sourceId: source.id, originUrl: 'https://example.invalid/' + sha, fetchedAt: new Date(), sha256: sha,
        mimeType: 'text/html', storageKey: 'k/' + sha, sizeBytes: 3, pageCount: 1, pageImageKeys: ['p/1.png'], titleRaw: 'Synthetic notice' } });
      const item = await prisma.intakeItem.create({ data: { route: 'scraper', documentId: doc.id, status: 'in_processing', rawText: 'synthetic text', ...extra } });
      return { item, doc };
    };
    const jobsNamed = async (name) => Number((await prisma.$queryRawUnsafe('select count(*)::int as c from pgboss.job where name = $1', name))[0].c);
    const itemState = async (itemId) => prisma.intakeItem.findUnique({ where: { id: itemId } });
    const settled = (itemId) => async () => { const row = await itemState(itemId); return row.status === 'linked' && row.recordId; };

    // 1. A burst of identical events for one rendered document: one triage job, one model call per step, one record.
    const a = await makeItem();
    const burst = await Promise.all([1, 2, 3, 4].map(() => listener.onRendered(new DocumentRenderedEvent(a.item.id, a.doc.id))));
    const finished = await waitFor(settled(a.item.id), 60000);
    await sleep(3000);
    const rowA = await itemState(a.item.id);
    out.burst = { finished, triageJobs: await jobsNamed(triageJob.name), extractJobs: await jobsNamed(extractJob.name), triageCalls: calls.triage, extractCalls: calls.extract,
      records: await prisma.record.count({ where: { id: rowA.recordId ?? '00000000-0000-0000-0000-000000000000' } }), status: rowA.status, triageLabel: rowA.triageLabel };

    // 2. The same event again after the item is finished: nothing runs the model and no second record appears.
    const before = { ...calls };
    const recordsBefore = await prisma.record.count();
    for (let i = 0; i < 2; i++) await listener.onRendered(new DocumentRenderedEvent(a.item.id, a.doc.id));
    await sleep(8000);
    out.late = { triageDelta: calls.triage - before.triage, extractDelta: calls.extract - before.extract, newRecords: (await prisma.record.count()) - recordsBefore, status: (await itemState(a.item.id)).status };

    // 3. An item that was already triaged but is still waiting (the event comes again before extraction ran): the model is not
    //    asked to triage again, and extraction happens once however many events arrive.
    const b = await makeItem({ triageLabel: 'civic_notice', triageReason: 'earlier run', localRelevance: 'city' });
    const callsB = { ...calls };
    await Promise.all([1, 2, 3].map(() => listener.onRendered(new DocumentRenderedEvent(b.item.id, b.doc.id))));
    const finishedB = await waitFor(settled(b.item.id), 60000);
    await sleep(3000);
    const rowB = await itemState(b.item.id);
    out.alreadyTriaged = { finished: finishedB, triageDelta: calls.triage - callsB.triage, extractDelta: calls.extract - callsB.extract,
      linkedRecords: await prisma.recordSource.count({ where: { documentId: b.doc.id } }), status: rowB.status };
    process.stdout.write('RESULT ' + JSON.stringify(out) + '\\n');
  } finally {
    for (const name of names) await boss.deleteQueue(name).catch(() => undefined);
    await queue.onApplicationShutdown();
    await prisma.$disconnect();
  }
})().catch((error) => {
  process.stderr.write(String(error.stack || error.message));
  process.exit(1);
});
`;

describe('Duplicate DocumentRenderedEvent on a real queue and database', () => {
  it('has one logical triage and extraction effect and never asks the model twice', () => {
    const result = spawnSync(process.execPath, ['-'], {
      input: script,
      cwd: apiDir,
      env: testEnv(),
      encoding: 'utf8',
      timeout: 170_000,
    });
    // Connection strings must not reach the test log.
    const stderr = result.stderr.replace(/postgres\S+/g, '[url]');
    expect({ status: result.status, stderr }).toMatchObject({ status: 0 });
    const line = result.stdout.split('\n').find((text) => text.startsWith('RESULT '));
    expect(JSON.parse(line!.slice('RESULT '.length))).toEqual({
      burst: {
        finished: true,
        triageJobs: 1,
        extractJobs: 1,
        triageCalls: 1,
        extractCalls: 1,
        records: 1,
        status: 'linked',
        triageLabel: 'civic_notice',
      },
      late: { triageDelta: 0, extractDelta: 0, newRecords: 0, status: 'linked' },
      alreadyTriaged: {
        finished: true,
        triageDelta: 0,
        extractDelta: 1,
        linkedRecords: 1,
        status: 'linked',
      },
    });
  });
});
