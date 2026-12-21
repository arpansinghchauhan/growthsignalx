import { spawnSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

// Runs in a child process: pg-boss is ESM-only and Jest cannot load it. The test database only; nothing external is called.
const script = `
const { loadConfig } = require('./dist/core/config/app-config');
const { findRepoRoot, readEnv } = require('./dist/core/config/env');
const { QueueService } = require('./dist/core/queue/queue.service');
const { PiiJob } = require('./dist/modules/processing/jobs/pii.job');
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
    const slow = { run: async (id, version) => { started.push(version); if (started.length === 1) await gate; }, recordFailure: async () => 1 };
    class KeyProbe extends PiiJob {
      name = 'int-test.pii.keys.' + stamp;
      retry = { retryLimit: 0, retryDelaySeconds: 0, retryBackoff: false };
    }
    const keyJob = new KeyProbe(slow);
    names.push(keyJob.name);
    const v1 = await queue.enqueue(keyJob, { intakeItemId: 'item-a', recordVersion: 1 });
    await queue.consume(keyJob);
    const running = await waitFor(() => started.length === 1, 20000);
    const v1Again = await queue.enqueue(keyJob, { intakeItemId: 'item-a', recordVersion: 1 });
    const v2 = await queue.enqueue(keyJob, { intakeItemId: 'item-a', recordVersion: 2 });
    release();
    const both = await waitFor(() => started.length === 2, 30000);
    out.keys = { v1: typeof v1, running, sameVersionBlocked: v1Again === null, newVersionQueued: typeof v2, bothRan: both, versions: started.slice().sort() };
    await boss.offWork(keyJob.name);

    // 2. a record that keeps failing before anything is saved is bounded: the job stops after the attempts, no endless retry
    let runs = 0;
    let counted = 0;
    const failing = { run: async () => { runs += 1; throw new Error('model down'); }, recordFailure: async () => (counted += 1) };
    class FailProbe extends PiiJob {
      name = 'int-test.pii.fail.' + stamp;
      retry = { retryLimit: 5, retryDelaySeconds: 0, retryBackoff: false };
    }
    const failJob = new FailProbe(failing);
    names.push(failJob.name);
    await queue.enqueue(failJob, { intakeItemId: 'item-f', recordVersion: 1 });
    await queue.consume(failJob);
    await waitFor(() => runs >= 3, 60000);
    await sleep(8000); // time for any retry beyond the bound to show up
    out.bounded = { runs, counted };
    await boss.offWork(failJob.name);

    // 3. the sweeper queues a stuck record once; a second pass while it waits queues nothing
    const rows = [{ recordId: 'r1', version: 3, intakeItemId: 'item-s' }];
    class SweepProbe extends PiiJob {
      name = 'int-test.pii.sweep.' + stamp;
      retry = { retryLimit: 0, retryDelaySeconds: 0, retryBackoff: false };
    }
    const sweepJob = new SweepProbe({ run: async () => undefined, recordFailure: async () => 1 });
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
      bounded: { runs: 3, counted: 3 },
      sweeper: { first: 1, second: 0 },
    });
  }, 180_000);
});
