import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LocalUrlSigner } from './local-url-signer';
import { StorageDriver } from './storage.driver';
import { StorageObjectNotFoundError } from './storage.errors';

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Files in a local folder, for dev and tests (ADR-0011). */
export class LocalStorageDriver implements StorageDriver {
  private readonly signer: LocalUrlSigner;

  constructor(
    private readonly root: string,
    private readonly publicUrl: string,
  ) {
    this.signer = new LocalUrlSigner(root);
  }

  async put(key: string, body: Buffer): Promise<void> {
    const path = join(this.root, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }

  async get(key: string): Promise<Buffer> {
    try {
      return await readFile(join(this.root, key));
    } catch (error) {
      if (isMissing(error)) throw new StorageObjectNotFoundError(key);
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      return (await stat(join(this.root, key))).isFile();
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  /** A link to the dev file route (LocalFilesController). */
  async signedUrl(key: string, expiresInSeconds: number): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const path = key.split('/').map(encodeURIComponent).join('/');
    const signature = await this.signer.sign(key, expires);
    return `${this.publicUrl}/${path}?expires=${expires}&sig=${signature}`;
  }
}
