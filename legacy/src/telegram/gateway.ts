import type { Api, RawApi } from "grammy";
import type { InlineKeyboardMarkup, Message } from "grammy/types";
import { config } from "../config.js";
import { logger } from "../logger.js";
import type { CacheStore } from "../cache/index.js";

export type SendResult =
  | { ok: true; messageId: number | null; kind: "ephemeral" | "regular" }
  | { ok: false; reason: string };

export interface EphemeralTarget {
  chatId: number;
  userId: number;
  messageThreadId?: number | null;
}

type SendMessageArgs = Parameters<RawApi["sendMessage"]>[0];
type EditEphemeralArgs = Parameters<RawApi["editEphemeralMessageText"]>[0];
type DeleteEphemeralArgs = Parameters<RawApi["deleteEphemeralMessage"]>[0];
type AnswerJoinQueryArgs = Parameters<RawApi["answerChatJoinRequestQuery"]>[0];

const MEMBER_STATUSES = new Set(["creator", "administrator", "member"]);

export class TelegramGateway {
  constructor(
    private readonly api: Api,
    private readonly cache: CacheStore,
    private readonly opts: { memberCacheSeconds?: number } = {},
  ) {}

  private memberCacheTtl(): number {
    return this.opts.memberCacheSeconds ?? config().MEMBER_CACHE_SECONDS;
  }

  /** Raw API call with one automatic retry on flood wait. */
  private async call<T>(operation: () => Promise<T>, label: string): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      const retryAfter = extractRetryAfter(error);
      if (retryAfter !== null && retryAfter <= 60) {
        logger().warn({ label, retryAfter }, "telegram flood wait, retrying once");
        await sleep(retryAfter * 1000 + 250);
        return operation();
      }
      throw error;
    }
  }

  async isMember(chatRef: number | string, userId: number): Promise<boolean> {
    const cacheKey = `member:${chatRef}:${userId}`;
    const cached = await this.cache.get(cacheKey);
    if (cached !== null) return cached === "1";
    try {
      const membership = await this.call(() => this.api.getChatMember(chatRef, userId), "getChatMember");
      const present =
        MEMBER_STATUSES.has(membership.status) ||
        (membership.status === "restricted" && (membership as { is_member?: boolean }).is_member === true);
      const ttl = present ? this.memberCacheTtl() : Math.max(5, Math.floor(this.memberCacheTtl() / 3));
      if (ttl > 0) await this.cache.set(cacheKey, present ? "1" : "0", ttl);
      return present;
    } catch (error) {
      if (isNotParticipantError(error)) {
        if (this.memberCacheTtl() > 0) await this.cache.set(cacheKey, "0", 10);
        return false;
      }
      throw error;
    }
  }

  async invalidateMembership(chatRef: number | string, userId: number): Promise<void> {
    await this.cache.del(`member:${chatRef}:${userId}`);
  }

  /**
   * Sends a message only its receiver can see. Bot API 10.0+ lets a bot
   * administrator address any member of the group at any time.
   */
  async sendEphemeral(
    target: EphemeralTarget,
    text: string,
    keyboard?: InlineKeyboardMarkup,
  ): Promise<SendResult> {
    try {
      const message = await this.call(
        () =>
          this.api.raw.sendMessage({
            chat_id: target.chatId,
            text,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            ...(target.messageThreadId ? { message_thread_id: target.messageThreadId } : {}),
            ephemeral_message_parameters: { receiver_user_id: target.userId },
            ...(keyboard ? { reply_markup: keyboard } : {}),
          } as SendMessageArgs),
        "sendEphemeral",
      );
      return { ok: true, messageId: message.message_id, kind: "ephemeral" };
    } catch (error) {
      logger().debug({ err: error, chatId: target.chatId, userId: target.userId }, "ephemeral delivery failed");
      return { ok: false, reason: describeError(error) };
    }
  }

  /** Ephemeral reply bound to a callback query: visible only to the person who tapped. */
  async replyEphemeralToCallback(
    callbackQueryId: string,
    text: string,
    keyboard?: InlineKeyboardMarkup,
    replaceMessage = false,
  ): Promise<SendResult> {
    try {
      const message = await this.call(
        () =>
          this.api.raw.sendMessage({
            text,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            ephemeral_message_parameters: {
              callback_query_id: callbackQueryId,
              ...(replaceMessage ? { replace_callback_query_message: true } : {}),
            },
            ...(keyboard ? { reply_markup: keyboard } : {}),
          } as SendMessageArgs),
        "replyEphemeralToCallback",
      );
      return { ok: true, messageId: message.message_id, kind: "ephemeral" };
    } catch (error) {
      logger().debug({ err: error }, "ephemeral callback reply failed");
      return { ok: false, reason: describeError(error) };
    }
  }

  async editEphemeral(
    chatId: number,
    userId: number,
    ephemeralMessageId: number,
    text: string,
    keyboard?: InlineKeyboardMarkup,
  ): Promise<boolean> {
    try {
      await this.call(
        () =>
          this.api.raw.editEphemeralMessageText({
            chat_id: chatId,
            receiver_user_id: userId,
            ephemeral_message_id: ephemeralMessageId,
            text,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            ...(keyboard ? { reply_markup: keyboard } : {}),
          } as EditEphemeralArgs),
        "editEphemeralMessageText",
      );
      return true;
    } catch (error) {
      logger().debug({ err: error, chatId, ephemeralMessageId }, "ephemeral edit failed");
      return false;
    }
  }

  async deleteEphemeral(chatId: number, userId: number, ephemeralMessageId: number): Promise<void> {
    try {
      await this.call(
        () =>
          this.api.raw.deleteEphemeralMessage({
            chat_id: chatId,
            receiver_user_id: userId,
            ephemeral_message_id: ephemeralMessageId,
          } as DeleteEphemeralArgs),
        "deleteEphemeralMessage",
      );
    } catch (error) {
      logger().debug({ err: error }, "ephemeral delete failed");
    }
  }

  async send(
    chatId: number,
    text: string,
    options: { keyboard?: InlineKeyboardMarkup; threadId?: number | null; silent?: boolean } = {},
  ): Promise<SendResult> {
    try {
      const message: Message = await this.call(
        () =>
          this.api.sendMessage(chatId, text, {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            disable_notification: options.silent ?? true,
            ...(options.threadId ? { message_thread_id: options.threadId } : {}),
            ...(options.keyboard ? { reply_markup: options.keyboard } : {}),
          }),
        "sendMessage",
      );
      return { ok: true, messageId: message.message_id, kind: "regular" };
    } catch (error) {
      return { ok: false, reason: describeError(error) };
    }
  }

  async restrict(chatId: number, userId: number, untilDate?: number): Promise<boolean> {
    try {
      await this.call(
        () =>
          this.api.restrictChatMember(
            chatId,
            userId,
            {
              can_send_messages: false,
              can_send_audios: false,
              can_send_documents: false,
              can_send_photos: false,
              can_send_videos: false,
              can_send_video_notes: false,
              can_send_voice_notes: false,
              can_send_polls: false,
              can_send_other_messages: false,
              can_add_web_page_previews: false,
              can_change_info: false,
              can_invite_users: false,
              can_pin_messages: false,
              can_manage_topics: false,
            },
            {
              use_independent_chat_permissions: true,
              ...(untilDate ? { until_date: untilDate } : {}),
            },
          ),
        "restrictChatMember",
      );
      return true;
    } catch (error) {
      logger().warn({ err: error, chatId, userId }, "failed to restrict member");
      return false;
    }
  }

  async unrestrict(chatId: number, userId: number): Promise<boolean> {
    try {
      await this.call(
        () =>
          this.api.restrictChatMember(
            chatId,
            userId,
            {
              can_send_messages: true,
              can_send_audios: true,
              can_send_documents: true,
              can_send_photos: true,
              can_send_videos: true,
              can_send_video_notes: true,
              can_send_voice_notes: true,
              can_send_polls: true,
              can_send_other_messages: true,
              can_add_web_page_previews: true,
              can_invite_users: true,
            },
            { use_independent_chat_permissions: true },
          ),
        "unrestrictChatMember",
      );
      return true;
    } catch (error) {
      logger().warn({ err: error, chatId, userId }, "failed to unrestrict member");
      return false;
    }
  }

  async approveJoinRequest(chatId: number, userId: number): Promise<boolean> {
    try {
      await this.call(() => this.api.approveChatJoinRequest(chatId, userId), "approveChatJoinRequest");
      return true;
    } catch (error) {
      logger().warn({ err: error, chatId, userId }, "failed to approve join request");
      return false;
    }
  }

  async declineJoinRequest(chatId: number, userId: number): Promise<boolean> {
    try {
      await this.call(() => this.api.declineChatJoinRequest(chatId, userId), "declineChatJoinRequest");
      return true;
    } catch (error) {
      logger().warn({ err: error, chatId, userId }, "failed to decline join request");
      return false;
    }
  }

  async answerJoinRequestQuery(queryId: string, result: "approve" | "decline" | "queue"): Promise<boolean> {
    try {
      await this.call(
        () =>
          this.api.raw.answerChatJoinRequestQuery({
            chat_join_request_query_id: queryId,
            result,
          } as AnswerJoinQueryArgs),
        "answerChatJoinRequestQuery",
      );
      return true;
    } catch (error) {
      logger().warn({ err: error, queryId }, "failed to answer join request query");
      return false;
    }
  }

  async createInviteLink(
    chatId: number,
    name: string,
    options: { createsJoinRequest?: boolean } = {},
  ): Promise<string | null> {
    try {
      const link = await this.call(
        () =>
          this.api.createChatInviteLink(chatId, {
            name,
            creates_join_request: options.createsJoinRequest ?? false,
          }),
        "createChatInviteLink",
      );
      return link.invite_link;
    } catch (error) {
      logger().warn({ err: error, chatId }, "failed to create invite link");
      return null;
    }
  }

  async revokeInviteLink(chatId: number, inviteLink: string): Promise<void> {
    try {
      await this.call(() => this.api.revokeChatInviteLink(chatId, inviteLink), "revokeChatInviteLink");
    } catch (error) {
      logger().debug({ err: error, chatId }, "failed to revoke invite link");
    }
  }

  async getChatMember(chatId: number | string, userId: number) {
    return this.call(() => this.api.getChatMember(chatId, userId), "getChatMember");
  }

  async getChat(chatId: number | string) {
    return this.call(() => this.api.getChat(chatId), "getChat");
  }

  async getMe() {
    return this.call(() => this.api.getMe(), "getMe");
  }

  async answerCallback(callbackQueryId: string, text?: string, alert = false): Promise<void> {
    try {
      await this.call(
        () => this.api.answerCallbackQuery(callbackQueryId, { text: text ?? "", show_alert: alert }),
        "answerCallbackQuery",
      );
    } catch (error) {
      logger().debug({ err: error }, "answerCallbackQuery failed");
    }
  }

  async setChatMenuButton(chatId: number, url: string): Promise<void> {
    try {
      await this.call(
        () =>
          this.api.setChatMenuButton({
            chat_id: chatId,
            menu_button: { type: "web_app", text: "Console", web_app: { url } },
          }),
        "setChatMenuButton",
      );
    } catch (error) {
      logger().debug({ err: error, chatId }, "setChatMenuButton failed");
    }
  }

  async setCommands(
    commands: Array<{ command: string; description: string; isEphemeral?: boolean }>,
    scope?: { type: "all_private_chats" } | { type: "all_group_chats" },
  ): Promise<void> {
    try {
      await this.call(
        () =>
          this.api.setMyCommands(
            commands.map((entry) => ({
              command: entry.command,
              description: entry.description,
              ...(entry.isEphemeral ? { is_ephemeral: true } : {}),
            })),
            scope ? { scope: scope as never } : undefined,
          ),
        "setMyCommands",
      );
    } catch (error) {
      logger().warn({ err: error }, "setMyCommands failed");
    }
  }
}

export function extractRetryAfter(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as {
    parameters?: { retry_after?: number };
    error_code?: number;
    payload?: { parameters?: { retry_after?: number } };
  };
  const retry = candidate.parameters?.retry_after ?? candidate.payload?.parameters?.retry_after;
  return typeof retry === "number" ? retry : null;
}

export function isNotParticipantError(error: unknown): boolean {
  const message = describeError(error).toLowerCase();
  return (
    message.includes("user not found") ||
    message.includes("participant_id_invalid") ||
    message.includes("user_not_participant") ||
    message.includes("chat member not found")
  );
}

export function describeError(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const candidate = error as { description?: string; message?: string; error_code?: number };
    if (candidate.description) return candidate.description;
    if (candidate.message) return candidate.message;
  }
  return String(error);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
