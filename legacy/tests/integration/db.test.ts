import { afterAll, beforeAll, describe, expect, it } from "vitest";

const connectionString = process.env.TEST_DATABASE_URL;
const suite = connectionString ? describe : describe.skip;

type Repos = typeof import("../../src/db/repositories.js");

// Each run gets its own id-range so repeated runs never collide.
const RUN = Math.floor(Date.now() / 1000) % 1_000_000;
const chatIdFor = (index: number): number => -1_009_000_000_000 - RUN * 10 - index;

suite("postgres persistence", () => {
  let repos: Repos;

  beforeAll(async () => {
    process.env.DATABASE_URL = connectionString as string;
    const { migrate } = await import("../../src/db/migrate.js");
    await migrate();
    repos = await import("../../src/db/repositories.js");
  });

  afterAll(async () => {
    const { closeDb } = await import("../../src/db/pool.js");
    await closeDb();
  });

  it("round-trips chat settings as jsonb", async () => {
    const chatId = chatIdFor(1);
    const chat = await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Alpha" });
    expect(chat.id).toBe(chatId);

    const updated = await repos.chats.updateSettings(chat.id, { gateMode: "combined", inviteRequirement: 2 });
    expect(updated?.settings).toMatchObject({ gateMode: "combined", inviteRequirement: 2 });

    const reread = await repos.chats.get(chat.id);
    expect((reread?.settings as Record<string, unknown>).inviteRequirement).toBe(2);
  });

  it("keeps gate channels unique per reference and ordered", async () => {
    const chatId = chatIdFor(2);
    await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Beta" });

    await repos.gateChannels.add({ chatId, channelRef: "@alpha_news", channelId: 111, title: "Alpha News" });
    await repos.gateChannels.add({ chatId, channelRef: "@alpha_news", channelId: 111, title: "Alpha News Renamed" });
    await repos.gateChannels.add({ chatId, channelRef: "@beta_news", channelId: 222, title: "Beta News" });

    const list = await repos.gateChannels.list(chatId);
    expect(list).toHaveLength(2);
    expect(list[0]?.title).toBe("Alpha News Renamed");
    expect(list[1]?.channel_ref).toBe("@beta_news");

    expect(await repos.gateChannels.remove(chatId, "@beta_news")).toBe(true);
    expect(await repos.gateChannels.list(chatId)).toHaveLength(1);
  });

  it("tracks member status and aggregates", async () => {
    const chatId = chatIdFor(3);
    await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Gamma" });

    await repos.members.ensureJoin({ chatId, userId: 501, source: "invite", inviterId: 500 });
    await repos.members.ensureJoin({ chatId, userId: 502, source: "direct_add" });
    await repos.members.markVerified(chatId, 501);
    await repos.members.bumpAttempt(chatId, 502);

    const stats = await repos.members.stats(chatId);
    expect(stats.total).toBe(2);
    expect(stats.verified).toBe(1);
    expect(stats.pending).toBe(1);

    const member = await repos.members.get(chatId, 501);
    expect(member?.inviter_id).toBe(500);
    expect(member?.verified_at).not.toBeNull();

    const pending = await repos.members.listPending(chatId);
    expect(pending.map((row) => row.user_id)).toEqual([502]);
  });

  it("counts referrals, applies the review delay and revokes early leavers", async () => {
    const chatId = chatIdFor(4);
    await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Delta" });

    expect(await repos.referrals.record({ chatId, inviterId: 700, inviteeId: 701 })).toBe(true);
    expect(await repos.referrals.record({ chatId, inviterId: 700, inviteeId: 701 })).toBe(false);
    expect(await repos.referrals.record({ chatId, inviterId: 701, inviteeId: 701 })).toBe(false);

    expect(await repos.referrals.confirmedCount(chatId, 700, 0)).toBe(1);
    expect(await repos.referrals.confirmedCount(chatId, 700, 60)).toBe(0);
    expect(await repos.referrals.pendingCount(chatId, 700, 60)).toBe(1);

    const revoked = await repos.referrals.markLeft(chatId, 701, 24);
    expect(revoked?.status).toBe("reverted");
    expect(await repos.referrals.confirmedCount(chatId, 700, 0)).toBe(0);
  });

  it("aggregates the daily analytics series", async () => {
    const chatId = chatIdFor(5);
    await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Epsilon" });

    await repos.analytics.bump(chatId, "joins", 2);
    await repos.analytics.bump(chatId, "verified");
    await repos.analytics.bump(chatId, "invites", 3);

    const totals = await repos.analytics.totals(chatId, 7);
    expect(totals).toMatchObject({ joins: 2, verified: 1, invites: 3 });

    const series = await repos.analytics.series(chatId, 7);
    expect(series).toHaveLength(1);
    expect(series[0]?.joins).toBe(2);
  });

  it("persists events for the funnel view", async () => {
    const chatId = chatIdFor(6);
    await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Zeta" });

    await repos.events.emit({ chatId, userId: 900, kind: "join" });
    await repos.events.emit({ chatId, userId: 900, kind: "gate_shown" });
    await repos.events.emit({ chatId, userId: 900, kind: "verified" });

    const funnel = await repos.events.funnel(chatId, 1);
    expect(funnel.join).toBe(1);
    expect(funnel.verified).toBe(1);
  });

  it("stores invite links addressable by ref and url", async () => {
    const chatId = chatIdFor(7);
    await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Eta" });

    await repos.inviteLinks.save({ chatId, userId: 1200, ref: "AbCdEf", url: "https://t.me/+AbCdEf" });

    expect((await repos.inviteLinks.findByUrl(chatId, "https://t.me/+AbCdEf"))?.user_id).toBe(1200);
    expect((await repos.inviteLinks.findByRef(chatId, "AbCdEf"))?.user_id).toBe(1200);

    await repos.inviteLinks.revoke(chatId, 1200);
    expect(await repos.inviteLinks.get(chatId, 1200)).toBeNull();
  });

  it("manages whitelist and blocklist entries", async () => {
    const chatId = chatIdFor(8);
    await repos.chats.ensure({ id: chatId, kind: "supergroup", title: "Theta" });

    await repos.access.addWhitelist(chatId, 1300, 1, "vip");
    expect(await repos.access.isWhitelisted(chatId, 1300)).toBe(true);
    expect(await repos.access.removeWhitelist(chatId, 1300)).toBe(true);

    await repos.access.block(1301, null, 1, "spam");
    expect(await repos.access.isBlocked(chatId, 1301)).toBe(true);
    await repos.access.unblock(1301, null);
    expect(await repos.access.isBlocked(chatId, 1301)).toBe(false);
  });
});
