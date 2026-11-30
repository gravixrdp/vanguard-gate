import type { CacheStore } from "../cache/index.js";

export interface RateLimitDecision {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
}

/** Fixed-window counter. Cheap, predictable, and good enough for UI actions. */
export async function consumeRateLimit(
  cache: CacheStore,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitDecision> {
  const count = await cache.increment(`rl:${key}`, windowSeconds);
  return {
    allowed: count <= limit,
    count,
    limit,
    retryAfterSeconds: count <= limit ? 0 : windowSeconds,
  };
}

export interface RaidSignal {
  joins: number;
  threshold: number;
  raid: boolean;
}

/**
 * Detects join spikes (coordinated raids / invite farming pushes).
 * The counter window is rolling-ish: it resets after `windowSeconds`.
 */
export class RaidGuard {
  constructor(
    private readonly cache: CacheStore,
    private readonly options: { threshold: number; windowSeconds: number },
  ) {}

  async recordJoin(chatId: number): Promise<RaidSignal> {
    const key = `raid:${chatId}:${Math.floor(Date.now() / (this.options.windowSeconds * 1000))}`;
    const joins = await this.cache.increment(key, this.options.windowSeconds * 2);
    return {
      joins,
      threshold: this.options.threshold,
      raid: joins >= this.options.threshold,
    };
  }

  async isRaidMode(chatId: number): Promise<boolean> {
    return (await this.cache.get(`raidmode:${chatId}`)) === "1";
  }

  async enableRaidMode(chatId: number, ttlSeconds = 900): Promise<void> {
    await this.cache.set(`raidmode:${chatId}`, "1", ttlSeconds);
  }

  async disableRaidMode(chatId: number): Promise<void> {
    await this.cache.del(`raidmode:${chatId}`);
  }
}

/**
 * Bot API does not expose account creation dates, so the only deterministic
 * proxy is the numeric user id (monotonically increasing with account age).
 */
export function isSuspiciousAccount(userId: number, minUserId: number): boolean {
  return minUserId > 0 && userId < minUserId;
}

export interface InviteAttribution {
  inviterId: number;
  inviteeId: number;
  existingInviterId?: number | null;
}

export function canAttributeInvite(input: InviteAttribution): { allowed: boolean; reason?: string } {
  if (input.inviterId === input.inviteeId) {
    return { allowed: false, reason: "self_invite" };
  }
  if (input.existingInviterId != null) {
    return { allowed: false, reason: "already_attributed" };
  }
  return { allowed: true };
}
