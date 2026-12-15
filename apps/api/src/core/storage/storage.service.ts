import { StorageDriver } from './storage.driver';
import { InvalidStorageKeyError } from './storage.errors';

/** Keys are relative, "/"-separated paths, so both drivers treat them the same way. */
function assertKey(key: string): void {
  const segments = key.split('/');
  const unsafe =
    /[\\:\0]/.test(key) || segments.some((part) => part === '' || part === '.' || part === '..');
  if (unsafe) throw new InvalidStorageKeyError(key);
}

export class StorageService {
  constructor(private readonly driver: StorageDriver) {}

  async put(key: string, body: Buffer, contentType?: string): Promise<void> {
    assertKey(key);
    await this.driver.put(key, body, contentType);
  }

  async get(key: string): Promise<Buffer> {
    assertKey(key);
    return this.driver.get(key);
  }

  async exists(key: string): Promise<boolean> {
    assertKey(key);
    return this.driver.exists(key);
  }

  async signedUrl(key: string, expiresInSeconds: number): Promise<string> {
    assertKey(key);
    return this.driver.signedUrl(key, expiresInSeconds);
  }
}
