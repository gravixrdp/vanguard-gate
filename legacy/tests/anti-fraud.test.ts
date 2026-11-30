import { afterEach, describe, expect, it } from "vitest";
import { MemoryCache } from "../src/cache/index.js";
import { RaidGuard, canAttributeInvite, consumeRateLimit, isSuspiciousAccount } from "../src/core/anti-fraud.js";

let cache: MemoryCache | undefined;

afterEach(async () => {
  await cache?.close();
  cache = undefined;
});

describe("consumeRateLimit", () => {
  it("allows the configured budget then blocks", async () => {
    cache = new MemoryCache();
    const first = await consumeRateLimit(cache, "verify:1:2", 2, 30);
    const second = await consumeRateLimit(cache, "verify:1:2", 2, 30);
    const third = await consumeRateLimit(cache, "verify:1:2", 2, 30);

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
    expect(third.count).toBe(3);
  });

  it("keeps counters isolated per key", async () => {
    cache = new MemoryCache();
    await consumeRateLimit(cache, "a", 1, 30);
    const other = await consumeRateLimit(cache, "b", 1, 30);
    expect(other.allowed).toBe(true);
  });
});

describe("RaidGuard", () => {
  it("flags a burst once the threshold is crossed", async () => {
    cache = new MemoryCache();
    const guard = new RaidGuard(cache, { threshold: 3, windowSeconds: 60 });
    expect((await guard.recordJoin(7)).raid).toBe(false);
    expect((await guard.recordJoin(7)).raid).toBe(false);
    expect((await guard.recordJoin(7)).raid).toBe(true);
  });

  it("persists raid mode flags", async () => {
    cache = new MemoryCache();
    const guard = new RaidGuard(cache, { threshold: 10, windowSeconds: 60 });
    await guard.enableRaidMode(5);
    expect(await guard.isRaidMode(5)).toBe(true);
    await guard.disableRaidMode(5);
    expect(await guard.isRaidMode(5)).toBe(false);
  });
});

describe("invite attribution rules", () => {
  it("rejects self invites", () => {
    expect(canAttributeInvite({ inviterId: 5, inviteeId: 5 }).allowed).toBe(false);
  });

  it("rejects a second inviter for the same member", () => {
    const decision = canAttributeInvite({ inviterId: 9, inviteeId: 5, existingInviterId: 3 });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("already_attributed");
  });

  it("accepts a first-time attribution", () => {
    expect(canAttributeInvite({ inviterId: 9, inviteeId: 5, existingInviterId: null }).allowed).toBe(true);
  });
});

describe("account age heuristic", () => {
  it("only flags ids below the configured floor", () => {
    expect(isSuspiciousAccount(100, 0)).toBe(false);
    expect(isSuspiciousAccount(100, 500)).toBe(true);
    expect(isSuspiciousAccount(900, 500)).toBe(false);
  });
});
