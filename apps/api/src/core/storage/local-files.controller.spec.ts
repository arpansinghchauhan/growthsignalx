import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ApiCoreModule } from '../api-core.module';
import { StorageConfig } from '../config/app-config';
import { APP_CONFIG, ConfigModule } from '../config/config.module';
import { configureApp } from '../configure-app';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const PUBLIC_URL = 'http://localhost:3001/api/v1/dev/files';

async function createApp(storage: StorageConfig): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule, ApiCoreModule, StorageModule],
  })
    .overrideProvider(APP_CONFIG)
    .useValue({ port: 3001, databaseUrl: 'unused', storage })
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

/** The path and query of a signed URL, as the test server receives it. */
const pathOf = (url: string) => url.slice(new URL(url).origin.length);

describe('GET /api/v1/dev/files', () => {
  let dir: string;
  let local: StorageConfig & { driver: 'local' };
  let app: INestApplication;
  let storage: StorageService;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gsx-files-'));
    local = { driver: 'local', localDir: dir, publicUrl: PUBLIC_URL, serveFiles: true };
    app = await createApp(local);
    storage = app.get(StorageService);
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
    await rm(`${dir}.key`, { force: true });
  });
  afterEach(() => jest.useRealTimers());

  const signedPath = async (key: string, seconds = 60) =>
    pathOf(await storage.signedUrl(key, seconds));

  it('serves a stored file from its signed URL', async () => {
    await storage.put('pages/1.png', Buffer.from('png-bytes'));
    const response = await request(app.getHttpServer()).get(await signedPath('pages/1.png'));
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.toString()).toBe('png-bytes');
  });

  it('serves names with spaces and Hindi characters', async () => {
    await storage.put('docs/सूचना 1.txt', Buffer.from('ok'));
    const response = await request(app.getHttpServer()).get(await signedPath('docs/सूचना 1.txt'));
    expect(response.text).toBe('ok');
  });

  it('sandboxes archived HTML so its scripts cannot run on the API origin', async () => {
    await storage.put('a.html', Buffer.from('<script>alert(1)</script>'));
    const response = await request(app.getHttpServer()).get(await signedPath('a.html'));
    expect(response.headers['content-security-policy']).toBe('sandbox');
  });

  it('serves PDFs without a sandbox, so the browser can display them', async () => {
    await storage.put('a.pdf', Buffer.from('%PDF'));
    const response = await request(app.getHttpServer()).get(await signedPath('a.pdf'));
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-security-policy']).toBeUndefined();
  });

  it.each([
    ['no signature', (path: string) => path.split('?')[0]!],
    ['another file', (path: string) => path.replace('secret-a', 'secret-b')],
    ['a changed expiry', (path: string) => path.replace(/expires=\d+/, 'expires=9999999999')],
    ['a changed signature', (path: string) => path.replace(/sig=.{8}/, 'sig=00000000')],
  ])('refuses %s', async (_case, tamper) => {
    await storage.put('secret-a.txt', Buffer.from('a'));
    await storage.put('secret-b.txt', Buffer.from('b'));
    const path = tamper(await signedPath('secret-a.txt'));
    expect((await request(app.getHttpServer()).get(path)).status).toBe(403);
  });

  it('refuses an expired URL', async () => {
    await storage.put('old.txt', Buffer.from('x'));
    jest.useFakeTimers({ now: Date.now() - 3600_000, doNotFake: ['nextTick', 'setImmediate'] });
    const path = await signedPath('old.txt', 60);
    jest.useRealTimers();
    expect((await request(app.getHttpServer()).get(path)).status).toBe(403);
  });

  it.each(['..%2f..%2fetc%2fpasswd', '%2e%2e/%2e%2e/secret', '..%5c..%5csecret'])(
    'never serves a path outside the storage folder: %s',
    async (encoded) => {
      const signed = await signedPath('x.txt');
      const query = signed.slice(signed.indexOf('?'));
      const response = await request(app.getHttpServer()).get(
        `/api/v1/dev/files/${encoded}${query}`,
      );
      expect([403, 404]).toContain(response.status);
    },
  );

  it('answers 404 for a file that is not stored', async () => {
    const response = await request(app.getHttpServer()).get(await signedPath('gone.txt'));
    expect(response.status).toBe(404);
  });

  it.each([
    ['in production', () => ({ ...local, serveFiles: false })],
    [
      'with the s3 driver',
      (): StorageConfig => ({
        driver: 's3',
        region: 'ap-south-1',
        bucket: 'docs',
        accessKey: 'test',
        secretKey: 'test',
        endpoint: undefined,
      }),
    ],
  ])('is off %s', async (_case, config) => {
    await storage.put('on.txt', Buffer.from('x'));
    const path = await signedPath('on.txt');
    const other = await createApp(config());
    expect((await request(other.getHttpServer()).get(path)).status).toBe(404);
    await other.close();
  });
});
