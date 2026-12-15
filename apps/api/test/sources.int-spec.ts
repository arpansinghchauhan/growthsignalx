import { ChildProcess, execFileSync, execSync, spawn } from 'node:child_process';
import { apiDir, testEnv as baseEnv } from './test-env';

const testEnv = () => baseEnv({ PORT: '3996', SESSION_SECRET: 'a'.repeat(40) });

/** Runs in a child process: Jest cannot load Prisma's engine (docs/ARCHITECTURE.md gotchas). */
const prismaScript = (body: string) => `
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('./dist/core/database/generated/client');
(async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  ${body}
  await prisma.$disconnect();
})().catch((error) => { console.error(String(error.message ?? error)); process.exit(1); });
`;

const READ = prismaScript(`
  const rows = await prisma.source.findMany({ include: { city: true } });
  console.log(JSON.stringify(rows.map((r) => ({ key: r.key, status: r.status, city: r.city?.slug ?? null }))));
`);
const PAUSE = prismaScript(`
  await prisma.source.update({ where: { key: 'kda_home' }, data: { status: 'paused' } });
`);
const RESUME = prismaScript(`
  await prisma.source.update({ where: { key: 'kda_home' }, data: { status: 'active' } });
`);

const run = (script: string) =>
  execFileSync(process.execPath, ['-e', script], { cwd: apiDir, env: testEnv(), encoding: 'utf8' });
const rows = () => JSON.parse(run(READ)) as { key: string; status: string; city: string | null }[];

async function bootApi(): Promise<ChildProcess> {
  const api = spawn(process.execPath, ['dist/main.js'], { cwd: apiDir, env: testEnv() });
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
  return api;
}

async function stop(api: ChildProcess) {
  const exited = new Promise((done) => api.once('exit', done));
  api.kill();
  await exited;
}

describe('source registry sync (real database)', () => {
  beforeAll(() => {
    execSync('pnpm exec prisma migrate deploy', { cwd: apiDir, env: testEnv(), stdio: 'pipe' });
  });
  afterAll(() => run(RESUME));

  it('fills the Source table on boot with the right city, and a manual pause survives a restart', async () => {
    let api = await bootApi();
    await stop(api);
    const first = rows();
    expect(first.find((r) => r.key === 'district_office_notices')).toMatchObject({
      city: 'kanpur',
    });
    expect(first.find((r) => r.key === 'rbi_press')).toMatchObject({ city: null });
    expect(first.filter((r) => r.status === 'active').length).toBeGreaterThanOrEqual(26);

    run(PAUSE);
    api = await bootApi();
    await stop(api);
    expect(rows().find((r) => r.key === 'kda_home')!.status).toBe('paused');
    expect(rows()).toHaveLength(first.length);
  });
});
