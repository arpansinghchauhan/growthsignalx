import { spawnSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

// Runs in a child process: pg-boss is ESM-only and Jest cannot load it. The test database only; nothing external is called.
const script = `
const { loadConfig } = require('./dist/core/config/app-config');
const { findRepoRoot, readEnv } = require('./dist/core/config/env');
const { QueueService } = require('./dist/core/queue/queue.service');
const { PiiJob } = require('./dist/modules/processing/jobs/pii.job');
const { PrismaService } = require('./dist/core/database/prisma.service');
const { DocumentRepository } = require('./dist/modules/collection/repositories/document.repository');
const { IntakeItemRepository } = require('./dist/modules/processing/repositories/intake-item.repository');
const { RecordRepository } = require('./dist/modules/processing/repositories/record.repository');
const { RecordPipelineRepository } = require('./dist/modules/processing/repositories/record-pipeline.repository');
const { AiCallService } = require('./dist/modules/processing/ai/ai-call.service');
const { MockAiClient } = require('./dist/modules/processing/ai/mock-ai-client');
const { PiiService } = require('./dist/modules/processing/services/pii.service');
const { EventEmitter2 } = require('@nestjs/event-emitter');
const { randomUUID } = require('node:crypto');
const { PiiRecheckSweeperService } = require('./dist/modules/processing/services/pii-recheck-sweeper.service');

const stamp = Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return true; await sleep(200); } return false; };

(async () => {
  const { PgBoss } = await import('pg-boss');
  const boss = new PgBoss(loadConfig(readEnv(), findRepoRoot()).databaseUrl);
  const queue = new QueueService(async () => boss);
  const names = [];
  const out = {};
  try {
    // 1. a check for a NEW record version is not suppressed by older work that is still running; the same version is
    const started = [];
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const slow = { run: async (id, expected) => { started.push(expected.recordVersion); if (started.length === 1) await gate; } };
    class KeyProbe extends PiiJob {
      name = 'int-test.pii.keys.' + stamp;
      retry = { retryLimit: 0, retryDelaySeconds: 0, retryBackoff: false };
    }
    const keyJob = new KeyProbe(slow);
    names.push(keyJob.name);
    const v1 = await queue.enqueue(keyJob, { intakeItemId: 'item-a', recordId: 'rec-k', recordVersion: 1 });
    await queue.consume(keyJob);
    const running = await waitFor(() => started.length === 1, 20000);
    // another intake item of the SAME record at the same version is the same work
    const v1Again = await queue.enqueue(keyJob, { intakeItemId: 'item-b', recordId: 'rec-k', recordVersion: 1 });
    const v2 = await queue.enqueue(keyJob, { intakeItemId: 'item-a', recordId: 'rec-k', recordVersion: 2 });
    release();
    const both = await waitFor(() => started.length === 2, 30000);
    out.keys = { v1: typeof v1, running, sameVersionBlocked: v1Again === null, newVersionQueued: typeof v2, bothRan: both, versions: started.slice().sort() };
    await boss.offWork(keyJob.name);

    // 2. the ACTUAL service, repositories and queue on the test database: a record whose model always fails is attempted at most
    //    3 times however many producers queue it (initial listener key, sweeper key, a second intake item); a terminal version is
    //    never read again, by re-enqueue or by the sweeper
    const prisma = new PrismaService({ databaseUrl: loadConfig(readEnv(), findRepoRoot()).databaseUrl });
    const srcData = { name: 'Probe', category: 'test', tier: 'D', priority: 'later', method: 'html_list', url: 'https://example.invalid/', status: 'active', consecutiveFailures: 0, deletedAt: null };
    const source = await prisma.source.upsert({ where: { key: 'int_pii_queue' }, create: { key: 'int_pii_queue', ...srcData }, update: srcData });
    const recordId = randomUUID();
    await prisma.record.create({ data: { id: recordId, slug: 'q-' + recordId.slice(0, 8), contentType: 'civic_notice', pillar: 'civic', scope: 'city',
      titleHi: 'सूची', summaryHi: 'सार', tags: [], suggestedAudiences: [], suggestedAreas: [] } });
    const itemIds = [];
    for (let i = 0; i < 2; i++) {
      const sha = randomUUID().replace(/-/g, '');
      const doc = await prisma.document.create({ data: { sourceId: source.id, originUrl: 'https://example.invalid/' + sha, fetchedAt: new Date(), sha256: sha,
        mimeType: 'application/pdf', storageKey: 'k/' + sha, sizeBytes: 3, pageCount: 1, pageImageKeys: ['p/1.png'] } });
      const item = await prisma.intakeItem.create({ data: { route: 'manual_link', documentId: doc.id, recordId, status: 'linked', rawText: 'सूची' } });
      itemIds.push(item.id);
    }
    let modelCalls = 0;
    const service = new PiiService(new IntakeItemRepository(prisma), new DocumentRepository(prisma), new RecordRepository(prisma),
      { get: async () => Buffer.from('png') },
      new AiCallService(new MockAiClient(async () => { modelCalls += 1; await sleep(150); throw new Error('model down'); })),
      { processing: { renderMaxPages: 30, modelTriage: 'm-triage' } }, new EventEmitter2());
    class RealProbe extends PiiJob {
      name = 'int-test.pii.real.' + stamp;
      retry = { retryLimit: 5, retryDelaySeconds: 0, retryBackoff: false };
    }
    const realJob = new RealProbe(service);
    names.push(realJob.name);
    const keys = [
      await queue.enqueue(realJob, { intakeItemId: itemIds[0], recordId }), // the drafted listener: unversioned
      await queue.enqueue(realJob, { intakeItemId: itemIds[0], recordId, recordVersion: 1 }), // the sweeper / a merge: versioned
      await queue.enqueue(realJob, { intakeItemId: itemIds[1], recordId, recordVersion: 1 }), // another intake item of the same record
    ];
    await queue.consume(realJob, { batchSize: 2 });
    const marker = async () => (await prisma.intakeItem.findMany({ where: { recordId } })).map((i) => i.error);
    await waitFor(() => modelCalls >= 3, 60000);
    await sleep(10000); // time for any attempt beyond the bound to show up
    const afterBound = modelCalls;
    const terminalMarkers = await marker();
    const reEnqueued = await queue.enqueue(realJob, { intakeItemId: itemIds[1], recordId, recordVersion: 1 }); // terminal re-enqueue
    await sleep(5000);
    const pipeline = new RecordPipelineRepository(prisma);
    // the real sweeper query (other specs share this database, so only this record is looked at; nothing is queued from here)
    const sweptTerminal = (await pipeline.findUncertified(new Date(Date.now() + 3600_000), 5000, 3)).filter((x) => x.recordId === recordId).length;
    const row = await prisma.record.findUnique({ where: { id: recordId } });
    out.real = { queuedByProducers: keys.map((k) => typeof k), modelCallsAtBound: afterBound, modelCallsAfterTerminalWork: modelCalls,
      markers: terminalMarkers, reEnqueueAccepted: typeof reEnqueued, sweptTerminal, versionUnchanged: row.version === 1, certified: row.piiCheckedAt !== null };
    await boss.offWork(realJob.name);
    await prisma.$disconnect();

    // 3. the sweeper queues a stuck record once; a second pass while it waits queues nothing
    const rows = [{ recordId: 'r1', version: 3, intakeItemId: 'item-s' }];
    class SweepProbe extends PiiJob {
      name = 'int-test.pii.sweep.' + stamp;
      retry = { retryLimit: 0, retryDelaySeconds: 0, retryBackoff: false };
    }
    const sweepJob = new SweepProbe({ run: async () => undefined });
    names.push(sweepJob.name);
    const sweeper = new PiiRecheckSweeperService({ findUncertified: async () => rows }, queue, sweepJob);
    const first = await sweeper.sweep(new Date());
    const second = await sweeper.sweep(new Date());
    out.sweeper = { first, second };
    process.stdout.write('RESULT ' + JSON.stringify(out) + '\\n');
  } finally {
    for (const name of names) await boss.deleteQueue(name).catch(() => undefined);
    await queue.onApplicationShutdown();
  }
})().catch((error) => {
  process.stderr.write(String(error.stack || error.message));
  process.exit(1);
});
`;

describe('PiiJob on pg-boss, against the test database', () => {
  it('keeps versions apart, bounds a failing record and queues a stuck one once', () => {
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
      keys: {
        v1: 'string',
        running: true,
        sameVersionBlocked: true,
        newVersionQueued: 'string',
        bothRan: true,
        versions: [1, 2],
      },
      real: {
        queuedByProducers: expect.any(Array),
        modelCallsAtBound: 3,
        modelCallsAfterTerminalWork: 3,
        markers: ['pii_failed:Error#3@v1', 'pii_failed:Error#3@v1'],
        reEnqueueAccepted: expect.any(String),
        sweptTerminal: 0,
        versionUnchanged: true,
        certified: false,
      },
      sweeper: { first: 1, second: 0 },
    });
  }, 180_000);
});
