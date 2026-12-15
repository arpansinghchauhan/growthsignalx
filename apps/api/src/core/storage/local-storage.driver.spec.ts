import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStorageDriver } from './local-storage.driver';
import { StorageObjectNotFoundError } from './storage.errors';

describe('LocalStorageDriver', () => {
  let dir: string;
  let driver: LocalStorageDriver;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gsx-driver-'));
    driver = new LocalStorageDriver(dir, 'http://localhost/files');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(`${dir}.key`, { force: true });
  });

  it('writes whole files and leaves no temp file behind', async () => {
    await driver.put('a/b.txt', Buffer.from('hello'));
    await driver.put('a/b.txt', Buffer.from('again'));
    expect((await driver.get('a/b.txt')).toString()).toBe('again');
    expect(await readdir(join(dir, 'a'))).toEqual(['b.txt']);
  });

  it('treats a key below a file, or naming a folder, as missing', async () => {
    await driver.put('file.txt', Buffer.from('x'));
    await driver.put('folder/inner.txt', Buffer.from('x'));
    expect(await driver.exists('file.txt/child')).toBe(false);
    await expect(driver.get('file.txt/child')).rejects.toBeInstanceOf(StorageObjectNotFoundError);
    await expect(driver.get('folder')).rejects.toBeInstanceOf(StorageObjectNotFoundError);
    expect(await driver.exists('folder')).toBe(false);
  });

  it('removes the temp file when the write cannot be completed', async () => {
    await writeFile(join(dir, 'blocker'), 'x');
    await expect(driver.put('blocker/child.txt', Buffer.from('x'))).rejects.toThrow();
    expect(await readdir(dir)).toEqual(['blocker']);
  });
});
