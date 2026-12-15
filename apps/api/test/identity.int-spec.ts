import { ChildProcess, execFileSync, execSync, spawn } from 'node:child_process';
import { apiDir, testEnv as baseEnv } from './test-env';

const port = '3998';
const base = `http://127.0.0.1:${port}/api/v1`;
const testEnv = () => baseEnv({ PORT: port, SESSION_SECRET: 'i'.repeat(40) });
const EMAIL = 'int-admin@example.org';
const PASSWORD = 'integration test password';

/** Runs in a child process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). */
const SEED = `
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('./dist/core/database/generated/client');
const { hash } = require('@node-rs/argon2');
(async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  await prisma.session.deleteMany({ where: { user: { email: process.env.SEED_EMAIL } } });
  await prisma.user.deleteMany({ where: { email: process.env.SEED_EMAIL } });
  await prisma.user.create({ data: {
    email: process.env.SEED_EMAIL, name: 'Int', role: 'admin', mustChangePassword: false,
    passwordHash: await hash(process.env.SEED_PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 }),
  } });
  console.log(JSON.stringify(await prisma.user.findFirst({ where: { email: process.env.SEED_EMAIL }, select: { id: true } })));
  await prisma.$disconnect();
})().catch((error) => { console.error(error.name); process.exit(1); });
`;

let api: ChildProcess;

async function call(path: string, init: { body?: object; token?: string; cookie?: string } = {}) {
  const response = await fetch(`${base}/${path}`, {
    method: init.body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.cookie ? { Cookie: init.cookie } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  return { status: response.status, body: (await response.json()) as any, cookie }; // eslint-disable-line @typescript-eslint/no-explicit-any -- test helper
}

describe('identity against the test database', () => {
  beforeAll(async () => {
    const env = testEnv();
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env, stdio: 'pipe' });
    execFileSync(process.execPath, ['-e', SEED], {
      cwd: apiDir,
      env: { ...env, SEED_EMAIL: EMAIL, SEED_PASSWORD: PASSWORD },
      stdio: 'pipe',
    });
    api = spawn(process.execPath, ['dist/main.js'], { cwd: apiDir, env });
    await new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error('api not ready')), 60_000);
      let log = '';
      api.stdout?.on('data', (chunk: Buffer) => {
        log += chunk.toString();
        if (log.includes(' ready')) {
          clearTimeout(timer);
          done();
        }
      });
      api.on('exit', () => fail(new Error('api exited')));
    });
  });
  afterAll(async () => {
    const exited = new Promise((done) => api.once('exit', done));
    api.kill();
    await exited;
  });

  it('logs in, rotates the refresh token once, and revokes the session on reuse', async () => {
    const login = await call('auth/login', { body: { email: EMAIL, password: PASSWORD } });
    expect(login.status).toBe(200);
    expect(JSON.stringify(login.body)).not.toMatch(/passwordHash|totpSecret/);
    const me = await call('auth/me', { token: login.body.data.accessToken });
    expect(me.body.data.email).toBe(EMAIL);

    const refreshed = await call('auth/refresh', { body: {}, cookie: login.cookie });
    expect(refreshed.status).toBe(200);
    expect(refreshed.cookie).not.toBe(login.cookie);

    expect((await call('auth/refresh', { body: {}, cookie: login.cookie })).status).toBe(401);
    expect((await call('auth/refresh', { body: {}, cookie: refreshed.cookie })).status).toBe(401);
  });

  it('two refreshes with the same token: exactly one wins', async () => {
    const login = await call('auth/login', { body: { email: EMAIL, password: PASSWORD } });
    const results = await Promise.all([
      call('auth/refresh', { body: {}, cookie: login.cookie }),
      call('auth/refresh', { body: {}, cookie: login.cookie }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('locks the account after 5 bad passwords, counted in the database', async () => {
    for (let i = 0; i < 5; i++) {
      expect(
        (await call('auth/login', { body: { email: EMAIL, password: 'wrong password!' } })).status,
      ).toBe(401);
    }
    const locked = await call('auth/login', { body: { email: EMAIL, password: PASSWORD } });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('AUTH_LOCKED');
  });
});
