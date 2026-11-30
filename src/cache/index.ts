import { Redis } from "ioredis";
import { logger } from "../logger.js";

export interface CacheStore {
  readonly kind: "redis" | "memory";
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  increment(key: string, ttlSeconds: number): Promise<number>;
  acquireLock(key: string, ttlSeconds: number): Promise<boolean>;
  releaseLock(key: string): Promise<void>;
  close(): Promise<void>;
}

export class MemoryCache implements CacheStore {
  readonly kind = "memory" as const;
  private readonly values = new Map<string, { value: string; expiresAt: number }>();
  private readonly locks = new Map<string, number>();
  private readonly sweeper: NodeJS.Timeout;

  constructor() {
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  private sweep(): void {
    const now = Date.now();
    for (const [key, entry] of this.values) {
      if (entry.expiresAt <= now) this.values.delete(key);
    }
    for (const [key, expiresAt] of this.locks) {
      if (expiresAt <= now) this.locks.delete(key);
    }
  }

  async get(key: string): Promise<string | null> {
    const entry = this.values.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.values.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.values.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(...keys: string[]): Promise<void> {
    for (const key of keys) this.values.delete(key);
  }

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const current = await this.get(key);
    const next = (current ? Number(current) : 0) + 1;
    const existing = this.values.get(key);
    const expiresAt = existing && existing.expiresAt > Date.now() ? existing.expiresAt : Date.now() + ttlSeconds * 1000;
    this.values.set(key, { value: String(next), expiresAt });
    return next;
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    const current = this.locks.get(key);
    if (current && current > Date.now()) return false;
    this.locks.set(key, Date.now() + ttlSeconds * 1000);
    return true;
  }

  async releaseLock(key: string): Promise<void> {
    this.locks.delete(key);
  }

  async close(): Promise<void> {
    clearInterval(this.sweeper);
    this.values.clear();
    this.locks.clear();
  }
}

export class RedisCache implements CacheStore {
  readonly kind = "redis" as const;

  constructor(private readonly client: Redis) {}

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.set(key, value, "EX", ttlSeconds);
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length > 0) await this.client.del(...keys);
  }

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const result = await this.client
      .multi()
      .incr(key)
      .expire(key, ttlSeconds, "NX")
      .exec();
    const value = result?.[0]?.[1];
    return typeof value === "number" ? value : Number(value ?? 0);
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.client.set(key, "1", "EX", ttlSeconds, "NX");
    return result === "OK";
  }

  async releaseLock(key: string): Promise<void> {
    await this.client.del(key);
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}

export async function createCache(redisUrl: string | undefined, label = "cache"): Promise<CacheStore> {
  if (!redisUrl) return new MemoryCache();
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    connectTimeout: 3000,
  });
  client.on("error", (error) => logger().warn({ err: error, label }, "redis error"));
  try {
    await client.connect();
    await client.ping();
    logger().info({ label }, "redis connection established");
    return new RedisCache(client);
  } catch (error) {
    logger().warn({ err: error, label }, "redis unavailable, falling back to in-memory cache");
    client.disconnect();
    return new MemoryCache();
  }
}
