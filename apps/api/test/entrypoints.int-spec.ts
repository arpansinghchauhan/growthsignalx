import { ChildProcess, execSync, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { assertSafeTestDatabase } from '../src/core/config/app-config';
import { readEnv } from '../src/core/config/env';

const apiDir = resolve(__dirname, '..');
const port = '3999';

/** Every child process is pointed at the test database, never at DATABASE_URL. */
function testEnv() {
  const env = readEnv();
  const url = assertSafeTestDatabase(env);
  return { ...env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url, PORT: port };
}

function start(entry: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, [`dist/${entry}.js`], { cwd: apiDir, env: testEnv() });
  let output = '';
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`${entry} was not ready in time`));
    }, 60_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(' ready')) {
        clearTimeout(timer);
        done(child);
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('exit', (code) => {
      clearTimeout(timer);
      // Connection strings must not reach the test log.
      fail(new Error(`${entry} exited with ${code}: ${output.replace(/postgres\S+/g, '[url]')}`));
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

  it('api starts and answers HTTP', async () => {
    const child = await start('main');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/nothing-here`);
      expect(response.status).toBe(404);
    } finally {
      await stop(child);
    }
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
