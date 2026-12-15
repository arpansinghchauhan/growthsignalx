import { ChildProcess, execFileSync, execSync, spawn } from 'node:child_process';
import { apiDir, testEnv as baseEnv } from './test-env';

const port = '3997';
const base = `http://127.0.0.1:${port}/api/v1`;
const testEnv = () => baseEnv({ PORT: port, SESSION_SECRET: 'a'.repeat(40) });
const ADMIN = 'audit-admin@example.org';
const TARGET = 'audit-target@example.org';
const PASSWORD = 'integration test password';

/** Runs in a child process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). */
const prismaScript = (body: string) => `
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('./dist/core/database/generated/client');
const { hash } = require('@node-rs/argon2');
(async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  ${body}
  await prisma.$disconnect();
})().catch((error) => { console.error(String(error.message ?? error)); process.exit(1); });
`;

const SEED = prismaScript(`
  const emails = [process.env.ADMIN_EMAIL, process.env.TARGET_EMAIL];
  await prisma.userCityRole.deleteMany({ where: { user: { email: { in: emails } } } });
  await prisma.session.deleteMany({ where: { user: { email: { in: emails } } } });
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  const passwordHash = await hash(process.env.PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  await prisma.user.create({ data: { email: emails[0], name: 'Audit admin', role: 'admin', mustChangePassword: false, passwordHash } });
  const target = await prisma.user.create({ data: { email: emails[1], name: 'Target', role: 'editor', mustChangePassword: false, passwordHash } });
  console.log(JSON.stringify({ targetId: target.id }));
`);

const COUNT_ROLES = prismaScript(`
  const rows = await prisma.userCityRole.findMany({ where: { userId: process.env.USER_ID } });
  console.log(JSON.stringify(rows.map((r) => ({ cityId: r.cityId, deleted: r.deletedAt !== null }))));
`);

const TAMPER = prismaScript(`
  await prisma.auditLog.updateMany({ where: { entityId: process.env.USER_ID }, data: { action: 'x' } });
`);
const TAMPER_DELETE = prismaScript(`
  await prisma.auditLog.deleteMany({ where: { entityId: process.env.USER_ID } });
`);

let api: ChildProcess;
let targetId: string;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper: bodies are read loosely
type Reply = { status: number; body: any };

async function call(
  method: string,
  path: string,
  init: { body?: object; token?: string } = {},
): Promise<Reply> {
  const response = await fetch(`${base}/${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

const run = (script: string, extra: Record<string, string>) =>
  execFileSync(process.execPath, ['-e', script], {
    cwd: apiDir,
    env: { ...testEnv(), ...extra },
    stdio: 'pipe',
  }).toString();

describe('audit log and city roles against the test database', () => {
  let token: string;

  beforeAll(async () => {
    const env = testEnv();
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env, stdio: 'pipe' });
    targetId = JSON.parse(
      run(SEED, { ADMIN_EMAIL: ADMIN, TARGET_EMAIL: TARGET, PASSWORD }),
    ).targetId;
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
    token = (await call('POST', 'auth/login', { body: { email: ADMIN, password: PASSWORD } })).body
      .data.accessToken;
  });
  afterAll(async () => {
    const exited = new Promise((done) => api.once('exit', done));
    api.kill();
    await exited;
  });

  it('writes one row per mutation, readable through GET /admin/audit, newest first', async () => {
    expect(
      (await call('PATCH', `admin/users/${targetId}`, { token, body: { name: 'Renamed' } })).status,
    ).toBe(200);
    expect(
      (
        await call('PUT', `admin/users/${targetId}/cities`, {
          token,
          body: { citySlugs: ['kanpur'] },
        })
      ).status,
    ).toBe(200);

    const log = await call('GET', `admin/audit?entityType=User&entityId=${targetId}`, { token });
    expect(log.status).toBe(200);
    const items = log.body.data.items;
    expect(log.body.data.total).toBe(2);
    expect(items.map((e: { action: string }) => e.action)).toEqual([
      'identity.user.setCities',
      'identity.user.update',
    ]);
    expect(items[0]).toMatchObject({
      before: { citySlugs: [] },
      after: { citySlugs: ['kanpur'] },
      entityId: targetId,
    });
    expect(items[1]).toMatchObject({ before: { name: 'Target' }, after: { name: 'Renamed' } });
    expect(items[1].requestId).toEqual(expect.any(String));
    expect(JSON.stringify(log.body)).not.toMatch(/passwordHash|totpSecret/);
  });

  it('removes and restores a city as one row, never a duplicate', async () => {
    const put = (citySlugs: string[]) =>
      call('PUT', `admin/users/${targetId}/cities`, { token, body: { citySlugs } });
    expect((await put([])).status).toBe(200);
    expect((await put(['kanpur'])).status).toBe(200);
    const rows = JSON.parse(run(COUNT_ROLES, { USER_ID: targetId }));
    expect(rows).toHaveLength(1);
    expect(rows[0].deleted).toBe(false);
  });

  it('refuses an unknown city and leaves the assignment alone', async () => {
    const response = await call('PUT', `admin/users/${targetId}/cities`, {
      token,
      body: { citySlugs: ['atlantis'] },
    });
    expect(response.status).toBe(404);
    expect(JSON.parse(run(COUNT_ROLES, { USER_ID: targetId }))).toHaveLength(1);
  });

  it('refuses to change or delete an audit row, in the database itself', () => {
    const attempt = (script: string) => {
      try {
        run(script, { USER_ID: targetId });
        return '';
      } catch (error) {
        return String((error as { stderr?: Buffer }).stderr);
      }
    };
    expect(attempt(TAMPER)).toContain('append-only');
    expect(attempt(TAMPER_DELETE)).toContain('append-only');
  });
});
