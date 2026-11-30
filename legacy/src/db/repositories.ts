import type {
  ChatRecord,
  EventKind,
  GateChannelRecord,
  InviteLinkRecord,
  MemberRecord,
  MemberSource,
  MemberStatus,
  ReferralRecord,
} from "../domain/types.js";
import { query, one, transaction } from "./pool.js";

// ---------------------------------------------------------------- chats

export const chats = {
  async ensure(input: {
    id: number;
    kind?: string;
    title?: string | null;
    username?: string | null;
    ownerId?: number | null;
  }): Promise<ChatRecord> {
    const row = await one<ChatRecord>(
      `INSERT INTO chats (id, kind, title, username, owner_id)
       VALUES ($1, COALESCE($2, 'supergroup'), $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET
         title = COALESCE(EXCLUDED.title, chats.title),
         username = COALESCE(EXCLUDED.username, chats.username),
         owner_id = COALESCE(EXCLUDED.owner_id, chats.owner_id),
         updated_at = now()
       RETURNING *`,
      [input.id, input.kind ?? null, input.title ?? null, input.username ?? null, input.ownerId ?? null],
    );
    if (!row) throw new Error("chat upsert returned no row");
    return row;
  },

  async get(id: number): Promise<ChatRecord | null> {
    return one<ChatRecord>("SELECT * FROM chats WHERE id = $1", [id]);
  },

  async listActive(): Promise<ChatRecord[]> {
    return query<ChatRecord>("SELECT * FROM chats WHERE is_active = TRUE ORDER BY created_at ASC");
  },

  async updateSettings(id: number, settings: Record<string, unknown>): Promise<ChatRecord | null> {
    return one<ChatRecord>(
      `UPDATE chats SET settings = $2::jsonb, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, JSON.stringify(settings)],
    );
  },

  async setActive(id: number, active: boolean): Promise<void> {
    await query("UPDATE chats SET is_active = $2, updated_at = now() WHERE id = $1", [id, active]);
  },

  async count(): Promise<number> {
    const row = await one<{ count: string }>("SELECT count(*)::text AS count FROM chats");
    return Number(row?.count ?? 0);
  },
};

// ---------------------------------------------------------- gate channels

export const gateChannels = {
  async list(chatId: number, onlyActive = true): Promise<GateChannelRecord[]> {
    return query<GateChannelRecord>(
      `SELECT * FROM gate_channels
       WHERE chat_id = $1 ${onlyActive ? "AND is_active = TRUE" : ""}
       ORDER BY position ASC, id ASC`,
      [chatId],
    );
  },

  async add(input: {
    chatId: number;
    channelRef: string;
    channelId?: number | null;
    title?: string | null;
    inviteUrl?: string | null;
    requiresJoinRequest?: boolean;
  }): Promise<GateChannelRecord> {
    const positionRow = await one<{ next: string }>(
      "SELECT COALESCE(max(position), -1) + 1 AS next FROM gate_channels WHERE chat_id = $1",
      [input.chatId],
    );
    const row = await one<GateChannelRecord>(
      `INSERT INTO gate_channels (chat_id, channel_ref, channel_id, title, invite_url, requires_join_request, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (chat_id, channel_ref) DO UPDATE SET
         channel_id = COALESCE(EXCLUDED.channel_id, gate_channels.channel_id),
         title = COALESCE(EXCLUDED.title, gate_channels.title),
         invite_url = COALESCE(EXCLUDED.invite_url, gate_channels.invite_url),
         requires_join_request = EXCLUDED.requires_join_request,
         is_active = TRUE
       RETURNING *`,
      [
        input.chatId,
        input.channelRef,
        input.channelId ?? null,
        input.title ?? null,
        input.inviteUrl ?? null,
        input.requiresJoinRequest ?? false,
        Number(positionRow?.next ?? 0),
      ],
    );
    if (!row) throw new Error("gate channel upsert returned no row");
    return row;
  },

  async remove(chatId: number, ref: string): Promise<boolean> {
    const rows = await query("DELETE FROM gate_channels WHERE chat_id = $1 AND channel_ref = $2 RETURNING id", [
      chatId,
      ref,
    ]);
    return rows.length > 0;
  },

  async clear(chatId: number): Promise<void> {
    await query("DELETE FROM gate_channels WHERE chat_id = $1", [chatId]);
  },

  async byRef(chatId: number, ref: string): Promise<GateChannelRecord | null> {
    return one<GateChannelRecord>("SELECT * FROM gate_channels WHERE chat_id = $1 AND channel_ref = $2", [
      chatId,
      ref,
    ]);
  },
};

// --------------------------------------------------------------- members

export const members = {
  async ensureJoin(input: {
    chatId: number;
    userId: number;
    source?: MemberSource;
    inviterId?: number | null;
    inviteRef?: string | null;
  }): Promise<MemberRecord> {
    const row = await one<MemberRecord>(
      `INSERT INTO members (chat_id, user_id, source, inviter_id, invite_ref)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (chat_id, user_id) DO UPDATE SET
         source = CASE WHEN members.status = 'verified' THEN members.source ELSE EXCLUDED.source END,
         inviter_id = COALESCE(members.inviter_id, EXCLUDED.inviter_id),
         invite_ref = COALESCE(members.invite_ref, EXCLUDED.invite_ref),
         status = CASE WHEN members.status = 'banned' THEN 'banned' ELSE members.status END
       RETURNING *`,
      [input.chatId, input.userId, input.source ?? "unknown", input.inviterId ?? null, input.inviteRef ?? null],
    );
    if (!row) throw new Error("member upsert returned no row");
    return row;
  },

  async get(chatId: number, userId: number): Promise<MemberRecord | null> {
    return one<MemberRecord>("SELECT * FROM members WHERE chat_id = $1 AND user_id = $2", [chatId, userId]);
  },

  async markVerified(chatId: number, userId: number): Promise<MemberRecord | null> {
    return one<MemberRecord>(
      `UPDATE members SET status = 'verified', verified_at = COALESCE(verified_at, now()),
         unlocked_at = now(), last_check_at = now()
       WHERE chat_id = $1 AND user_id = $2 RETURNING *`,
      [chatId, userId],
    );
  },

  async setStatus(chatId: number, userId: number, status: MemberStatus): Promise<void> {
    await query("UPDATE members SET status = $3 WHERE chat_id = $1 AND user_id = $2", [chatId, userId, status]);
  },

  async bumpAttempt(chatId: number, userId: number): Promise<number> {
    const row = await one<{ attempts: number }>(
      `UPDATE members SET attempts = attempts + 1, last_check_at = now()
       WHERE chat_id = $1 AND user_id = $2 RETURNING attempts`,
      [chatId, userId],
    );
    return row?.attempts ?? 0;
  },

  async listPending(chatId: number, limit = 200): Promise<MemberRecord[]> {
    return query<MemberRecord>(
      `SELECT * FROM members WHERE chat_id = $1 AND status = 'pending'
       ORDER BY joined_at ASC LIMIT $2`,
      [chatId, limit],
    );
  },

  async stats(chatId: number): Promise<Record<MemberStatus | "total", number>> {
    const rows = await query<{ status: string; count: string }>(
      "SELECT status, count(*)::text AS count FROM members WHERE chat_id = $1 GROUP BY status",
      [chatId],
    );
    const result: Record<string, number> = { total: 0, pending: 0, verified: 0, banned: 0, left: 0 };
    for (const row of rows) {
      result[row.status] = Number(row.count);
      result.total = (result.total ?? 0) + Number(row.count);
    }
    return result as Record<MemberStatus | "total", number>;
  },

  async search(chatId: number, term: string, limit = 10): Promise<MemberRecord[]> {
    const numeric = /^\d+$/.test(term) ? Number(term) : null;
    return query<MemberRecord>(
      `SELECT * FROM members
       WHERE chat_id = $1 AND ($2::bigint IS NOT NULL AND user_id = $2::bigint)
       ORDER BY joined_at DESC LIMIT $3`,
      [chatId, numeric, limit],
    );
  },
};

// ------------------------------------------------------------- referrals

export const referrals = {
  async record(input: {
    chatId: number;
    inviterId: number;
    inviteeId: number;
    ref?: string | null;
  }): Promise<boolean> {
    if (input.inviterId === input.inviteeId) return false;
    const rows = await query(
      `INSERT INTO referrals (chat_id, inviter_id, invitee_id, ref)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (chat_id, invitee_id) DO NOTHING
       RETURNING id`,
      [input.chatId, input.inviterId, input.inviteeId, input.ref ?? null],
    );
    return rows.length > 0;
  },

  async confirmedCount(chatId: number, inviterId: number, delayMinutes: number): Promise<number> {
    const row = await one<{ count: string }>(
      `SELECT count(*)::text AS count FROM referrals
       WHERE chat_id = $1 AND inviter_id = $2 AND status = 'active'
         AND created_at <= now() - ($3::int * interval '1 minute')`,
      [chatId, inviterId, delayMinutes],
    );
    return Number(row?.count ?? 0);
  },

  async pendingCount(chatId: number, inviterId: number, delayMinutes: number): Promise<number> {
    const row = await one<{ count: string }>(
      `SELECT count(*)::text AS count FROM referrals
       WHERE chat_id = $1 AND inviter_id = $2 AND status = 'active'
         AND created_at > now() - ($3::int * interval '1 minute')`,
      [chatId, inviterId, delayMinutes],
    );
    return Number(row?.count ?? 0);
  },

  async totalCount(chatId: number, inviterId: number): Promise<number> {
    const row = await one<{ count: string }>(
      `SELECT count(*)::text AS count FROM referrals
       WHERE chat_id = $1 AND inviter_id = $2 AND status IN ('active', 'left')`,
      [chatId, inviterId],
    );
    return Number(row?.count ?? 0);
  },

  async markLeft(chatId: number, inviteeId: number, retentionHours: number): Promise<ReferralRecord | null> {
    return one<ReferralRecord>(
      `UPDATE referrals
       SET status = CASE
         WHEN $3::int = 0 THEN 'left'
         WHEN created_at > now() - ($3::int * interval '1 hour') THEN 'reverted'
         ELSE 'left' END,
         left_at = now()
       WHERE chat_id = $1 AND invitee_id = $2 AND status = 'active'
       RETURNING *`,
      [chatId, inviteeId, retentionHours],
    );
  },

  async listByInviter(chatId: number, inviterId: number, limit = 20): Promise<ReferralRecord[]> {
    return query<ReferralRecord>(
      `SELECT * FROM referrals WHERE chat_id = $1 AND inviter_id = $2
       ORDER BY created_at DESC LIMIT $3`,
      [chatId, inviterId, limit],
    );
  },

  async leaderboard(chatId: number, limit = 10): Promise<Array<{ inviter_id: number; total: number }>> {
    return query<{ inviter_id: number; total: number }>(
      `SELECT inviter_id, count(*)::int AS total FROM referrals
       WHERE chat_id = $1 AND status = 'active'
       GROUP BY inviter_id ORDER BY total DESC LIMIT $2`,
      [chatId, limit],
    );
  },
};

// ----------------------------------------------------------- invite links

export const inviteLinks = {
  async get(chatId: number, userId: number): Promise<InviteLinkRecord | null> {
    return one<InviteLinkRecord>(
      "SELECT * FROM invite_links WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE",
      [chatId, userId],
    );
  },

  async save(input: { chatId: number; userId: number; ref: string; url: string }): Promise<InviteLinkRecord> {
    const row = await one<InviteLinkRecord>(
      `INSERT INTO invite_links (chat_id, user_id, ref, url)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (chat_id, user_id) DO UPDATE SET
         ref = EXCLUDED.ref, url = EXCLUDED.url, is_active = TRUE
       RETURNING *`,
      [input.chatId, input.userId, input.ref, input.url],
    );
    if (!row) throw new Error("invite link upsert returned no row");
    return row;
  },

  async findByRef(chatId: number, ref: string): Promise<InviteLinkRecord | null> {
    return one<InviteLinkRecord>("SELECT * FROM invite_links WHERE chat_id = $1 AND ref = $2", [chatId, ref]);
  },

  async findByUrl(chatId: number, url: string): Promise<InviteLinkRecord | null> {
    return one<InviteLinkRecord>("SELECT * FROM invite_links WHERE chat_id = $1 AND url = $2", [chatId, url]);
  },

  async revoke(chatId: number, userId: number): Promise<void> {
    await query("UPDATE invite_links SET is_active = FALSE WHERE chat_id = $1 AND user_id = $2", [chatId, userId]);
  },
};

// --------------------------------------------------------- join requests

export const joinRequests = {
  async record(input: { chatId: number; userId: number; queryId?: string | null }): Promise<void> {
    await query(
      `INSERT INTO join_requests (chat_id, user_id, query_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (chat_id, user_id) DO UPDATE SET
         query_id = COALESCE(EXCLUDED.query_id, join_requests.query_id), created_at = now(), decided = NULL`,
      [input.chatId, input.userId, input.queryId ?? null],
    );
  },

  async decide(chatId: number, userId: number, decision: "approved" | "declined"): Promise<void> {
    await query(
      `UPDATE join_requests SET decided = $3, decided_at = now()
       WHERE chat_id = $1 AND user_id = $2`,
      [chatId, userId, decision],
    );
  },
};

// ------------------------------------------------------- access control

export const access = {
  async isWhitelisted(chatId: number, userId: number): Promise<boolean> {
    const row = await one("SELECT 1 FROM whitelist WHERE chat_id = $1 AND user_id = $2", [chatId, userId]);
    return row !== null;
  },

  async addWhitelist(chatId: number, userId: number, createdBy: number, reason?: string): Promise<void> {
    await query(
      `INSERT INTO whitelist (chat_id, user_id, created_by, reason) VALUES ($1, $2, $3, $4)
       ON CONFLICT (chat_id, user_id) DO NOTHING`,
      [chatId, userId, createdBy, reason ?? null],
    );
  },

  async removeWhitelist(chatId: number, userId: number): Promise<boolean> {
    const rows = await query("DELETE FROM whitelist WHERE chat_id = $1 AND user_id = $2 RETURNING user_id", [
      chatId,
      userId,
    ]);
    return rows.length > 0;
  },

  async listWhitelist(chatId: number, limit = 20): Promise<Array<{ user_id: number; reason: string | null }>> {
    return query("SELECT user_id, reason FROM whitelist WHERE chat_id = $1 ORDER BY created_at DESC LIMIT $2", [
      chatId,
      limit,
    ]);
  },

  async isBlocked(chatId: number, userId: number): Promise<boolean> {
    const row = await one(
      "SELECT 1 FROM blocklist WHERE user_id = $1 AND (chat_id = $2 OR chat_id IS NULL)",
      [userId, chatId],
    );
    return row !== null;
  },

  async block(userId: number, chatId: number | null, createdBy: number, reason?: string): Promise<void> {
    await query(
      `INSERT INTO blocklist (user_id, chat_id, created_by, reason) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [userId, chatId, createdBy, reason ?? null],
    );
  },

  async unblock(userId: number, chatId: number | null): Promise<void> {
    await query("DELETE FROM blocklist WHERE user_id = $1 AND chat_id IS NOT DISTINCT FROM $2", [userId, chatId]);
  },
};

// ---------------------------------------------------------------- events

export const events = {
  async emit(input: { chatId: number; userId?: number | null; kind: EventKind; payload?: Record<string, unknown> }): Promise<void> {
    await query("INSERT INTO events (chat_id, user_id, kind, payload) VALUES ($1, $2, $3, $4::jsonb)", [
      input.chatId,
      input.userId ?? null,
      input.kind,
      JSON.stringify(input.payload ?? {}),
    ]);
  },

  async funnel(chatId: number, days = 30): Promise<Record<string, number>> {
    const rows = await query<{ kind: string; count: string }>(
      `SELECT kind, count(*)::text AS count FROM events
       WHERE chat_id = $1 AND created_at >= now() - ($2::int * interval '1 day')
       GROUP BY kind`,
      [chatId, days],
    );
    const result: Record<string, number> = {};
    for (const row of rows) result[row.kind] = Number(row.count);
    return result;
  },

  async recent(chatId: number, limit = 20): Promise<Array<{ kind: string; user_id: number | null; created_at: Date }>> {
    return query(
      "SELECT kind, user_id, created_at FROM events WHERE chat_id = $1 ORDER BY created_at DESC LIMIT $2",
      [chatId, limit],
    );
  },
};

// ------------------------------------------------------------- analytics

const DAILY_COLUMNS = {
  joins: "joins",
  verified: "verified",
  invites: "invites",
  leaves: "leaves",
  declines: "declines",
  raids: "raids",
} as const;

export type DailyMetric = keyof typeof DAILY_COLUMNS;

export const analytics = {
  async bump(chatId: number, metric: DailyMetric, amount = 1): Promise<void> {
    const column = DAILY_COLUMNS[metric];
    await query(
      `INSERT INTO analytics_daily (chat_id, day, ${column}) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, $2)
       ON CONFLICT (chat_id, day) DO UPDATE SET ${column} = analytics_daily.${column} + EXCLUDED.${column}`,
      [chatId, amount],
    );
  },

  async series(chatId: number, days = 14): Promise<Array<{
    day: string;
    joins: number;
    verified: number;
    invites: number;
    leaves: number;
    declines: number;
  }>> {
    return query(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, joins, verified, invites, leaves, declines
       FROM analytics_daily
       WHERE chat_id = $1 AND day >= (now() AT TIME ZONE 'UTC')::date - ($2::int - 1)
       ORDER BY day ASC`,
      [chatId, days],
    );
  },

  async totals(chatId: number, days = 30): Promise<{
    joins: number;
    verified: number;
    invites: number;
    leaves: number;
    declines: number;
  }> {
    const row = await one<Record<string, string>>(
      `SELECT COALESCE(sum(joins),0)::text AS joins, COALESCE(sum(verified),0)::text AS verified,
              COALESCE(sum(invites),0)::text AS invites, COALESCE(sum(leaves),0)::text AS leaves,
              COALESCE(sum(declines),0)::text AS declines
       FROM analytics_daily WHERE chat_id = $1 AND day >= (now() AT TIME ZONE 'UTC')::date - ($2::int - 1)`,
      [chatId, days],
    );
    return {
      joins: Number(row?.joins ?? 0),
      verified: Number(row?.verified ?? 0),
      invites: Number(row?.invites ?? 0),
      leaves: Number(row?.leaves ?? 0),
      declines: Number(row?.declines ?? 0),
    };
  },
};

// ------------------------------------------------------------- audit log

export const audit = {
  async log(input: {
    chatId?: number | null;
    actorId?: number | null;
    action: string;
    target?: string | null;
    meta?: Record<string, unknown>;
  }): Promise<void> {
    await query(
      "INSERT INTO audit_log (chat_id, actor_id, action, target, meta) VALUES ($1, $2, $3, $4, $5::jsonb)",
      [input.chatId ?? null, input.actorId ?? null, input.action, input.target ?? null, JSON.stringify(input.meta ?? {})],
    );
  },

  async recent(chatId: number, limit = 10): Promise<Array<{ action: string; actor_id: number | null; created_at: Date }>> {
    return query(
      "SELECT action, actor_id, created_at FROM audit_log WHERE chat_id = $1 ORDER BY created_at DESC LIMIT $2",
      [chatId, limit],
    );
  },
};

export const meta = {
  async get<T>(key: string): Promise<T | null> {
    const row = await one<{ value: T }>("SELECT value FROM bot_meta WHERE key = $1", [key]);
    return row?.value ?? null;
  },

  async set(key: string, value: unknown): Promise<void> {
    await query(
      `INSERT INTO bot_meta (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)],
    );
  },
};

export { transaction };
