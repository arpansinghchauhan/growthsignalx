import { ChildProcess, execSync, spawn, spawnSync } from 'node:child_process';
import { apiDir, testEnv as baseEnv } from './test-env';

const port = '3999';
const testEnv = () => baseEnv({ PORT: port });

const output = new Map<ChildProcess, () => string>();

function start(entry: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, [`dist/${entry}.js`], { cwd: apiDir, env: testEnv() });
  let log = '';
  output.set(child, () => log);
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`${entry} was not ready in time`));
    }, 60_000);
    const read = (chunk: Buffer) => {
      log += chunk.toString();
      if (log.includes(' ready')) {
        clearTimeout(timer);
        done(child);
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('exit', (code) => {
      clearTimeout(timer);
      // Connection strings must not reach the test log.
      fail(new Error(`${entry} exited with ${code}: ${log.replace(/postgres\S+/g, '[url]')}`));
    });
  });
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise((done) => child.once('exit', done));
  child.kill();
  await exited;
}

describe('the three API processes, against the test database', () => {
  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env: testEnv(), stdio: 'pipe' });
  });

  it('api starts, answers HTTP and serves the docs', async () => {
    const child = await start('main');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/nothing-here`);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
      expect((await fetch(`http://127.0.0.1:${port}/api/docs-json`)).status).toBe(200);

      const health = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
      expect(health.status).toBe(200);
      const body = (await health.json()) as { data: unknown; meta: { requestId: string } };
      expect(body.data).toEqual({ status: 'ok', db: 'ok', queue: 'ok' });
      // Both config syncs ran against the real database.
      const api = `http://127.0.0.1:${port}/api/v1/public`;
      const cities = await fetch(`${api}/cities`, { headers: { 'X-Edition': 'jaankar-bano' } });
      expect(cities.status).toBe(200);
      expect(((await cities.json()) as { data: object[] }).data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ slug: 'kanpur', status: 'live' }),
          expect.objectContaining({ slug: 'lucknow', status: 'coming_soon' }),
        ]),
      );
      const edition = await fetch(`${api}/editions/resolve?host=growthsignalx.com`);
      expect(await edition.json()).toMatchObject({ data: { slug: 'growthsignalx' } });
      // The access log line follows the response.
      await new Promise((done) => setTimeout(done, 500));
      const lines = output.get(child)!().trim().split('\n');
      const entries = lines.map((line) => JSON.parse(line) as { requestId: string | null });
      expect(entries.some((entry) => entry.requestId === body.meta.requestId)).toBe(true);
    } finally {
      await stop(child);
    }
  });

  it('api starts again on synced tables and changes nothing', async () => {
    const child = await start('main');
    try {
      const log = output.get(child)!();
      expect(log).toContain('2 in config, 0 added, 0 updated, 0 removed');
      expect(log).toContain('2 in config, 0 added, 0 updated"');
    } finally {
      await stop(child);
    }
  });

  it('refuses to boot without DATABASE_URL and names it', () => {
    // An empty real variable wins over .env, so this holds on a developer machine too.
    const result = spawnSync(process.execPath, ['dist/main.js'], {
      cwd: apiDir,
      env: { ...testEnv(), DATABASE_URL: '' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.status).toBe(1);
    const lines = result.stdout.trim().split('\n');
    const entries = lines.map((line) => JSON.parse(line) as { level: string; message: string });
    expect(entries).toContainEqual(
      expect.objectContaining({
        level: 'error',
        message: expect.stringContaining('DATABASE_URL'),
      }),
    );
  });

  it.each(['worker', 'scheduler'])('%s starts and stays running', async (entry) => {
    const child = await start(entry);
    try {
      await new Promise((done) => setTimeout(done, 2000));
      expect(child.exitCode).toBeNull();
    } finally {
      await stop(child);
    }
  });
});
