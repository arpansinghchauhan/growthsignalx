import { spawnSync } from 'node:child_process';
import { apiDir, testEnv } from './test-env';

// Runs in a child process: pg-boss is ESM-only and Jest cannot load it.
const script = `
const { loadConfig } = require('./dist/core/config/app-config');
const { findRepoRoot, readEnv } = require('./dist/core/config/env');
const { QueueService } = require('./dist/core/queue/queue.service');
const { BaseJob } = require('./dist/core/queue/base-job');

const name = 'int-test.probe.' + Date.now();
const attempts = [];
let finished;
const done = new Promise((resolve) => (finished = resolve));

class Probe extends BaseJob {
  name = name;
  retry = { retryLimit: 2, retryDelaySeconds: 0, retryBackoff: false };
  idempotencyKey(data) { return data.key; }
  async handle(data) {
    attempts.push(data.key);
    if (attempts.length === 1) throw new Error('first attempt fails');
    finished();
  }
}

(async () => {
  const { PgBoss } = await import('pg-boss');
  const boss = new PgBoss(loadConfig(readEnv(), findRepoRoot()).databaseUrl);
  const queue = new QueueService(async () => boss);
  const job = new Probe();
  try {
    const first = await queue.enqueue(job, { key: 'a' });
    const duplicate = await queue.enqueue(job, { key: 'a' });
    await queue.consume(job);
    await done;
    await boss.offWork(name);
    const again = await queue.enqueue(job, { key: 'a' });
    process.stdout.write('RESULT ' + JSON.stringify({
      first: typeof first, duplicate, again: typeof again, attempts: attempts.length,
    }) + '\\n');
  } finally {
    await boss.deleteQueue(name);
    await queue.onApplicationShutdown();
  }
})().catch((error) => {
  process.stderr.write(String(error.message));
  process.exit(1);
});
`;

describe('BaseJob on pg-boss, against the test database', () => {
  it('runs a job once per idempotency key and retries it after a failure', () => {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: apiDir,
      env: testEnv(),
      encoding: 'utf8',
      timeout: 90_000,
    });
    // Connection strings must not reach the test log.
    const stderr = result.stderr.replace(/postgres\S+/g, '[url]');
    expect({ status: result.status, stderr }).toMatchObject({ status: 0 });
    const line = result.stdout.split('\n').find((text) => text.startsWith('RESULT '));
    expect(JSON.parse(line!.slice('RESULT '.length))).toEqual({
      first: 'string',
      duplicate: null,
      again: 'string',
      attempts: 2,
    });
  }, 120_000);
});
