import { access, gateChannels, members, referrals } from "../db/repositories.js";
import type { GateChannelRecord, GateEvaluation } from "../domain/types.js";
import type { ChatSettings } from "../domain/settings.js";
import type { TelegramGateway } from "../telegram/gateway.js";
import { evaluateGate, type GateChannelInput } from "../core/gate-engine.js";
import { logger } from "../logger.js";

export interface AccessContext {
  chatId: number;
  userId: number;
  settings: ChatSettings;
  threadId?: number | null;
  linkedChannelId?: number | null;
}

export interface AccessSnapshot {
  evaluation: GateEvaluation;
  channels: GateChannelRecord[];
  admin: boolean;
  whitelisted: boolean;
  linkedChannelMember: boolean;
  suspicious: boolean;
}

function channelUrl(record: GateChannelRecord): string | null {
  if (record.invite_url) return record.invite_url;
  if (record.channel_ref.startsWith("@")) return `https://t.me/${record.channel_ref.slice(1)}`;
  return null;
}

export class AccessService {
  constructor(private readonly gateway: TelegramGateway) {}

  async snapshot(context: AccessContext): Promise<AccessSnapshot> {
    const records = await gateChannels.list(context.chatId);
    const settings = context.settings;

    let admin = false;
    try {
      const membership = await this.gateway.getChatMember(context.chatId, context.userId);
      admin = membership.status === "creator" || membership.status === "administrator";
    } catch (error) {
      logger().debug({ err: error, chatId: context.chatId }, "admin lookup failed");
    }

    const whitelisted = await access.isWhitelisted(context.chatId, context.userId);

    let linkedChannelMember = false;
    if (settings.bypassLinkedChannel && context.linkedChannelId) {
      try {
        linkedChannelMember = await this.gateway.isMember(context.linkedChannelId, context.userId);
      } catch (error) {
        logger().debug({ err: error, channel: context.linkedChannelId }, "linked channel lookup failed");
      }
    }

    const channels: GateChannelInput[] = [];
    for (const record of records) {
      const ref = record.channel_id ?? record.channel_ref;
      let isMember = false;
      try {
        isMember = await this.gateway.isMember(ref, context.userId);
      } catch (error) {
        logger().warn({ err: error, channel: record.channel_ref }, "channel membership lookup failed");
      }
      channels.push({
        ref: record.channel_ref,
        title: record.title ?? record.channel_ref,
        url: channelUrl(record),
        isMember,
        required: true,
      });
    }

    const confirmed = await referrals.confirmedCount(
      context.chatId,
      context.userId,
      settings.inviteCreditDelayMinutes,
    );
    const pending = await referrals.pendingCount(context.chatId, context.userId, settings.inviteCreditDelayMinutes);

    const evaluation = evaluateGate({
      settings,
      channels,
      invites: { confirmed, pending },
      bypass: { admin, whitelist: whitelisted, linkedChannel: linkedChannelMember },
    });

    return {
      evaluation,
      channels: records,
      admin,
      whitelisted,
      linkedChannelMember,
      suspicious: false,
    };
  }

  async isMember(chatId: number, userId: number): Promise<boolean> {
    try {
      const membership = await this.gateway.getChatMember(chatId, userId);
      return (
        membership.status === "creator" ||
        membership.status === "administrator" ||
        membership.status === "member" ||
        (membership.status === "restricted" && (membership as { is_member?: boolean }).is_member === true)
      );
    } catch {
      return false;
    }
  }

  async memberRow(chatId: number, userId: number) {
    return members.get(chatId, userId);
  }
}
