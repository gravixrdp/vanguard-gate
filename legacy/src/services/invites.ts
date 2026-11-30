import { randomBytes } from "node:crypto";
import { analytics, events, inviteLinks, members, referrals } from "../db/repositories.js";
import type { ChatSettings } from "../domain/settings.js";
import type { TelegramGateway } from "../telegram/gateway.js";
import { canAttributeInvite } from "../core/anti-fraud.js";
import { logger } from "../logger.js";

export interface InviteAttributionInput {
  chatId: number;
  inviteeId: number;
  inviteUrl?: string | null;
  inviteName?: string | null;
}

export interface InviteAttributionResult {
  inviterId: number | null;
  reason: string;
}

function refFor(userId: number): string {
  return `v${userId.toString(36)}${randomBytes(2).toString("hex")}`;
}

export class InviteService {
  constructor(private readonly gateway: TelegramGateway) {}

  async linkFor(chatId: number, userId: number): Promise<string | null> {
    const existing = await inviteLinks.get(chatId, userId);
    if (existing) return existing.url;

    const draftRef = refFor(userId);
    const url = await this.gateway.createInviteLink(chatId, `vanguard-${draftRef}`);
    if (!url) return null;
    const ref = extractRefFromUrl(url) ?? draftRef;
    await inviteLinks.save({ chatId, userId, ref, url });
    return url;
  }

  async refreshLink(chatId: number, userId: number): Promise<string | null> {
    const existing = await inviteLinks.get(chatId, userId);
    if (existing) await this.gateway.revokeInviteLink(chatId, existing.url);
    await inviteLinks.revoke(chatId, userId);
    return this.linkFor(chatId, userId);
  }

  async attribute(input: InviteAttributionInput): Promise<InviteAttributionResult> {
    const record = await this.resolveLink(input.chatId, input.inviteUrl, input.inviteName);
    if (!record) return { inviterId: null, reason: "unknown_link" };

    const member = await members.get(input.chatId, input.inviteeId);
    const attribution = canAttributeInvite({
      inviterId: record.user_id,
      inviteeId: input.inviteeId,
      existingInviterId: member?.inviter_id ?? null,
    });
    if (!attribution.allowed) return { inviterId: record.user_id, reason: attribution.reason ?? "rejected" };

    const inserted = await referrals.record({
      chatId: input.chatId,
      inviterId: record.user_id,
      inviteeId: input.inviteeId,
      ref: record.ref,
    });

    if (inserted) {
      await analytics.bump(input.chatId, "invites");
      await events.emit({
        chatId: input.chatId,
        userId: record.user_id,
        kind: "invite_confirmed",
        payload: { inviteeId: input.inviteeId },
      });
    }

    return { inviterId: record.user_id, reason: inserted ? "recorded" : "duplicate" };
  }

  private async resolveLink(chatId: number, url?: string | null, name?: string | null) {
    if (url) {
      const direct = await inviteLinks.findByUrl(chatId, url);
      if (direct) return direct;
      const ref = extractRefFromUrl(url);
      if (ref) {
        const byRef = await inviteLinks.findByRef(chatId, ref);
        if (byRef) return byRef;
      }
    }
    if (name) {
      const marker = name.startsWith("vanguard-") ? name.slice("vanguard-".length) : name;
      const byName = await inviteLinks.findByRef(chatId, marker);
      if (byName) return byName;
    }
    return null;
  }

  async onMemberLeft(chatId: number, userId: number, settings: ChatSettings): Promise<void> {
    const reverted = await referrals.markLeft(chatId, userId, settings.referralRetentionHours);
    if (reverted) {
      await events.emit({
        chatId,
        userId: reverted.inviter_id,
        kind: "invite_reverted",
        payload: { inviteeId: userId, status: reverted.status },
      });
      logger().info(
        { chatId, inviterId: reverted.inviter_id, inviteeId: userId, status: reverted.status },
        "referral credit revoked",
      );
    }
    await analytics.bump(chatId, "leaves");
    await events.emit({ chatId, userId, kind: "leave" });
  }
}

export function extractRefFromUrl(url: string): string | null {
  const match = url.match(/t\.me\/\+([A-Za-z0-9_-]+)/);
  return match?.[1] ?? null;
}
