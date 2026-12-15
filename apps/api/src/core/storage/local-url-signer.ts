import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

/**
 * Signs links to locally stored files, like S3 presigned URLs. The key is created on first use
 * beside the storage folder, so the api, worker and scheduler processes share it.
 */
export class LocalUrlSigner {
  private readonly keyFile: string;

  constructor(storageDir: string) {
    this.keyFile = `${resolve(storageDir)}.key`;
  }

  async sign(key: string, expires: number): Promise<string> {
    return createHmac('sha256', await this.secret())
      .update(`${expires}\n${key}`)
      .digest('hex');
  }

  async verify(key: string, expires: number, signature: string): Promise<boolean> {
    if (!Number.isInteger(expires) || expires * 1000 < Date.now()) return false;
    const expected = Buffer.from(await this.sign(key, expires));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private async secret(): Promise<Buffer> {
    await mkdir(dirname(this.keyFile), { recursive: true });
    try {
      await writeFile(this.keyFile, randomBytes(32), { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const secret = await readFile(this.keyFile);
    if (secret.length < 32) throw new Error(`Signing key file is incomplete: ${this.keyFile}`);
    return secret;
  }
}
