import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { LocalUrlSigner } from './local-url-signer';
import { StorageDriver } from './storage.driver';
import { StorageObjectNotFoundError } from './storage.errors';

/** A key below a file (ENOTDIR) or naming a folder (EISDIR) is a key that holds nothing. */
const isMissing = (error: unknown) =>
  ['ENOENT', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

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
    // Temp file, then rename, so a reader never sees half a file.
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, body);
      await rename(temp, path);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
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
