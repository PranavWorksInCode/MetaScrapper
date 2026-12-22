import fs from 'node:fs/promises';
import path from 'node:path';

interface CacheEnvelope<T> {
  expiresAt: number;
  value: T;
}

/**
 * Two-layer TTL cache (in-memory O(1) Map + optional JSON disk persistence)
 * to eliminate redundant network calls on repeated profile runs.
 */
export class TtlCache<T> {
  private readonly memory = new Map<string, CacheEnvelope<T>>();
  private readonly diskDir: string | undefined;

  constructor(diskDir?: string) {
    this.diskDir = diskDir;
  }

  async get(key: string): Promise<T | null> {
    const now = Date.now();
    const memEntry = this.memory.get(key);
    if (memEntry) {
      if (memEntry.expiresAt > now) {
        return memEntry.value;
      }
      this.memory.delete(key);
    }

    if (!this.diskDir) return null;

    const filePath = this.keyToPath(key);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as CacheEnvelope<T>;
      if (parsed.expiresAt > now) {
        this.memory.set(key, parsed);
        return parsed.value;
      }
      await fs.unlink(filePath).catch(() => undefined);
    } catch {
      // Cache miss or unreadable cache file
    }
    return null;
  }

  async set(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    const envelope: CacheEnvelope<T> = {
      expiresAt: Date.now() + ttlSeconds * 1000,
      value,
    };
    this.memory.set(key, envelope);

    if (!this.diskDir) return;
    try {
      await fs.mkdir(this.diskDir, { recursive: true });
      await fs.writeFile(this.keyToPath(key), JSON.stringify(envelope), 'utf8');
    } catch {
      // Non-fatal if disk cache cannot be written
    }
  }

  private keyToPath(key: string): string {
    const safe = key.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.diskDir!, `${safe}.json`);
  }
}
