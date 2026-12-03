import { readFile, rename, rm, writeFile } from 'node:fs/promises';

/**
 * Where the intervals.icu API key lives: encrypted with the operating
 * system's protection (Electron `safeStorage`: DPAPI on Windows, tied to the
 * Windows user), in a file of its own. The key never goes back to a renderer;
 * only whether one is set, and whose it is, are shared.
 */
export interface KeyCrypto {
  /** False if the OS can't protect secrets (then we refuse to store the key). */
  isAvailable(): boolean;
  encrypt(plain: string): Uint8Array;
  decrypt(cipher: Uint8Array): string;
}

export interface StoredAccount {
  athleteId: string;
  athleteName: string;
}

interface KeyFile {
  version: 1;
  /** The encrypted key, base64. */
  key: string;
  athleteId: string;
  athleteName: string;
}

export class KeyStore {
  constructor(
    private readonly filePath: string,
    private readonly crypto: KeyCrypto,
  ) {}

  /** Store `apiKey` (encrypted) along with whose it is. */
  async save(apiKey: string, account: StoredAccount): Promise<void> {
    if (!this.crypto.isAvailable()) {
      throw new Error('This computer cannot store the key securely, so it was not saved');
    }
    const file: KeyFile = {
      version: 1,
      key: Buffer.from(this.crypto.encrypt(apiKey)).toString('base64'),
      ...account,
    };
    // Write then rename, so a crash never leaves half a file.
    const tmp = `${this.filePath}.tmp`;
    await writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    await rename(tmp, this.filePath);
  }

  /** The account, without decrypting the key. `null` if none is stored. */
  async account(): Promise<StoredAccount | null> {
    const file = await this.read();
    return file && { athleteId: file.athleteId, athleteName: file.athleteName };
  }

  /** The decrypted key, or `null` if none is stored or it can't be decrypted. */
  async key(): Promise<string | null> {
    const file = await this.read();
    if (!file || !this.crypto.isAvailable()) return null;
    try {
      return this.crypto.decrypt(Buffer.from(file.key, 'base64'));
    } catch {
      // E.g. the file was copied from another Windows user: treat as no key.
      return null;
    }
  }

  async clear(): Promise<void> {
    await rm(this.filePath, { force: true });
  }

  private async read(): Promise<KeyFile | null> {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(this.filePath, 'utf8'));
    } catch {
      return null;
    }
    const f = raw as Partial<KeyFile> | null;
    if (
      !f ||
      typeof f.key !== 'string' ||
      typeof f.athleteId !== 'string' ||
      typeof f.athleteName !== 'string'
    ) {
      return null;
    }
    return { version: 1, key: f.key, athleteId: f.athleteId, athleteName: f.athleteName };
  }
}
