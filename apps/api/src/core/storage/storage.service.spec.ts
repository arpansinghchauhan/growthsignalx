import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { LocalStorageDriver } from './local-storage.driver';
import { S3StorageDriver } from './s3-storage.driver';
import { InvalidStorageKeyError, StorageObjectNotFoundError } from './storage.errors';
import { StorageService } from './storage.service';

const PUBLIC_URL = 'http://localhost:3001/api/v1/dev/files';

interface Harness {
  service: StorageService;
  cleanup: () => Promise<void>;
}

async function localHarness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'gsx-storage-'));
  return {
    service: new StorageService(new LocalStorageDriver(dir, PUBLIC_URL)),
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
      await rm(`${dir}.key`, { force: true });
    },
  };
}

/** A real S3Client whose network call is replaced by an in-memory bucket. */
function fakeS3Client(): S3Client {
  const objects = new Map<string, Buffer>();
  const client = new S3Client({
    region: 'ap-south-1',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });
  const missing = (name: string) => Object.assign(new Error(name), { name });
  jest.spyOn(client, 'send').mockImplementation((async (command: unknown) => {
    if (command instanceof PutObjectCommand) {
      objects.set(command.input.Key!, command.input.Body as Buffer);
      return {};
    }
    if (command instanceof GetObjectCommand) {
      const body = objects.get(command.input.Key!);
      if (!body) throw missing('NoSuchKey');
      return { Body: { transformToByteArray: async () => body } };
    }
    if (command instanceof HeadObjectCommand) {
      if (!objects.has(command.input.Key!)) throw missing('NotFound');
      return {};
    }
    throw new Error('unexpected command');
  }) as never);
  return client;
}

async function s3Harness(): Promise<Harness> {
  return {
    service: new StorageService(new S3StorageDriver(fakeS3Client(), 'test-bucket')),
    cleanup: async () => {},
  };
}

describe.each([
  ['local', localHarness],
  ['s3 (mocked)', s3Harness],
])('StorageService with the %s driver', (_name, createHarness) => {
  let harness: Harness;
  let storage: StorageService;

  beforeEach(async () => {
    harness = await createHarness();
    storage = harness.service;
  });
  afterEach(() => harness.cleanup());

  it('returns the bytes that were put', async () => {
    const body = Buffer.from('जानकार बनो');
    await storage.put('documents/2026/a.pdf', body, 'application/pdf');
    expect(await storage.get('documents/2026/a.pdf')).toEqual(body);
  });

  it('overwrites an existing object', async () => {
    await storage.put('a.txt', Buffer.from('old'));
    await storage.put('a.txt', Buffer.from('new'));
    expect((await storage.get('a.txt')).toString()).toBe('new');
  });

  it('reports whether an object exists', async () => {
    expect(await storage.exists('a.txt')).toBe(false);
    await storage.put('a.txt', Buffer.from('x'));
    expect(await storage.exists('a.txt')).toBe(true);
  });

  it('fails with a not-found error for a missing object', async () => {
    await expect(storage.get('missing.txt')).rejects.toThrow(StorageObjectNotFoundError);
  });

  it('gives a URL that points at the object', async () => {
    await storage.put('pages/1.png', Buffer.from('x'));
    const url = new URL(await storage.signedUrl('pages/1.png', 60));
    expect(url.pathname.endsWith('/pages/1.png')).toBe(true);
  });

  it.each(['', '/etc/passwd', '../secret', 'a/../../b', 'a\\b', 'C:/x', 'a//b', './a'])(
    'rejects the unsafe key %j',
    async (key) => {
      await expect(storage.put(key, Buffer.from('x'))).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.get(key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.exists(key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.signedUrl(key, 60)).rejects.toThrow(InvalidStorageKeyError);
    },
  );
});

describe('driver specifics', () => {
  it('local: stores the file inside the configured folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gsx-storage-'));
    const storage = new StorageService(new LocalStorageDriver(dir, PUBLIC_URL));
    await storage.put('a/b.txt', Buffer.from('x'));
    expect(await readFile(join(dir, 'a', 'b.txt'), 'utf8')).toBe('x');
    const url = new URL(await storage.signedUrl('a/b.txt', 60));
    expect(url.origin + url.pathname).toBe(`${PUBLIC_URL}/a/b.txt`);
    expect(url.searchParams.get('sig')).toMatch(/^[0-9a-f]{64}$/);
    await rm(`${dir}.key`, { force: true });
    await rm(dir, { recursive: true, force: true });
  });

  it('s3: the signed URL carries a signature and the requested expiry', async () => {
    const storage = new StorageService(new S3StorageDriver(fakeS3Client(), 'test-bucket'));
    const url = new URL(await storage.signedUrl('a.txt', 120));
    expect(url.searchParams.get('X-Amz-Expires')).toBe('120');
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });

  it('s3: errors other than not-found are not swallowed', async () => {
    const client = fakeS3Client();
    jest.spyOn(client, 'send').mockImplementation((async () => {
      throw Object.assign(new Error('denied'), { name: 'AccessDenied' });
    }) as never);
    const storage = new StorageService(new S3StorageDriver(client, 'test-bucket'));
    await expect(storage.exists('a.txt')).rejects.toThrow('denied');
    await expect(storage.get('a.txt')).rejects.toThrow('denied');
  });
});
