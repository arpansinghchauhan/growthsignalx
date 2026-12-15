import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStorageService } from './storage.module';

describe('createStorageService', () => {
  it('builds a local store for the local driver', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gsx-storage-'));
    await createStorageService({
      driver: 'local',
      localDir: dir,
      publicUrl: 'http://localhost:3001/api/v1/dev/files',
      serveFiles: true,
    }).put('a.txt', Buffer.from('x'));
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('x');
    await rm(dir, { recursive: true, force: true });
  });

  it('builds an S3 store that uses the configured endpoint and bucket', async () => {
    const storage = createStorageService({
      driver: 's3',
      region: 'ap-south-1',
      bucket: 'docs',
      accessKey: 'test',
      secretKey: 'test',
      endpoint: 'https://objects.example.test',
    });
    const url = new URL(await storage.signedUrl('a.txt', 60));
    expect(url.host).toBe('objects.example.test');
    expect(url.pathname).toBe('/docs/a.txt');
  });
});
