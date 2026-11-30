import type { Bot } from "grammy";
import type { ChatJoinRequest } from "grammy/types";
import type { AppContext } from "../context.js";
import type { AppServices } from "../../app.js";import {
  analytics,
  access as accessRepo,
  chats,
  events,
  joinRequests,
  members,
  referrals,
} from "../../db/repositories.js";
import { chatTitleFor, groupUrl, isGroupChatType } from "../../domain/chat.js";
import { parseSettings, type ChatSettings } from "../../domain/settings.js";
import type { ChatRecord } from "../../domain/types.js";
import { logger } from "../../logger.js";
import { b, code, DIVIDER, escapeHtml, muted } from "../../telegram/format.js";
import { runVerificationFlow, type FlowChat } from "../flows.js";
import { deliverCard } from "../delivery.js";
import { gateKeyboard, unlockedKeyboard } from "../views/keyboards.js";
import { errorCard, joinRequestCard, suspiciousCard, unlockedCard } from "../views/cards.js";
import { adminPanelKeyboard } from "../views/keyboards.js";

const PRESENT_STATUSES = new Set(["creator", "administrator", "member"]);
const GROUP_TYPES = new Set(["group", "supergroup"]);

function isPresent(member: { status: string; is_member?: boolean }): boolean {
  if (PRESENT_STATUSES.has(member.status)) return true;
  return member.status === "restricted" && member.is_member === true;
}

interface ChatContext {
  record: ChatRecord;
  settings: ChatSettings;
  flowChat: FlowChat;
}

async function resolveChat(chat: {
  id: number;
  type: string;
  title?: string;
  username?: string;
}, ownerId?: number | null): Promise<ChatContext> {
  const record =
    (await chats.get(chat.id)) ??
    (await chats.ensure({
      id: chat.id,
      kind: chat.type,
      title: chat.title ?? null,
      username: chat.username ?? null,
      ownerId: ownerId ?? null,
    }));
  const settings = parseSettings(record.settings);
  return {
    record,
    settings,
    flowChat: {
      id: record.id,
      title: record.title,
      username: record.username,
      settings,
    },
  };
}

export function registerAccessHandlers(bot: Bot<AppContext>, services: AppServices): void {
  const { gateway } = services;

  // ------------------------------------------------------------- deployment
  bot.on("my_chat_member", async (ctx) => {
    const update = ctx.myChatMember;
    const chat = update.chat;
    const status = update.new_chat_member.status;
    const previous = update.old_chat_member.status;
    if (!["member", "administrator"].includes(status)) return;
    if (["member", "administrator"].includes(previous)) return;
    if (!GROUP_TYPES.has(chat.type)) return;

    const { settings } = await resolveChat(chat, ctx.from?.id ?? null);
    await chats.setActive(chat.id, true);
    if (services.consoleUrl) await gateway.setChatMenuButton(chat.id, services.consoleUrl);

    if (ctx.from) {
      await deliverCard(
        services,
        {
          chatId: chat.id,
          userId: ctx.from.id,
          chatTitle: chatTitleFor(chat),
          settings,
          isDirectChat: false,
        },
        {
          text: [
            `${b("VANGUARD")} · ${escapeHtml("DEPLOYMENT READY")}`,
            DIVIDER,
            `${b(chatTitleFor(chat))}`,
            "",
            "Access control is active in this community.",
            "",
            muted(
              "Grant the bot administrator rights with Invite Users and Restrict Members so the gate can manage entry, invites and member approvals.",
            ),
          ].join("\n"),
          keyboard: adminPanelKeyboard(chat.id, services.consoleUrl),
        },
      );
    }
    logger().info({ chatId: chat.id, addedBy: ctx.from?.id }, "bot deployed to chat");
  });

  // --------------------------------------------------------- member updates
  bot.on("chat_member", async (ctx) => {
    const update = ctx.chatMember;
    const chat = update.chat;
    if (!GROUP_TYPES.has(chat.type)) return;
    const user = update.new_chat_member.user;
    if (user.is_bot) return;

    const wasPresent = isPresent(update.old_chat_member);
    const nowPresent = isPresent(update.new_chat_member);

    if (!wasPresent && nowPresent) {
      await handleJoin(services, chat, { id: user.id, is_bot: user.is_bot }, update.invite_link ?? null, "invite");
      return;
    }

    if (wasPresent && !nowPresent) {
      const { settings } = await resolveChat(chat);
      await members.setStatus(chat.id, user.id, "left");
      await services.invites.onMemberLeft(chat.id, user.id, settings);
    }
  });

  // ------------------------------------------------------- new_chat_members
  bot.on("message:new_chat_members", async (ctx) => {
    const message = ctx.message;
    if (!message || !ctx.chat || !GROUP_TYPES.has(ctx.chat.type)) return;
    for (const member of message.new_chat_members ?? []) {
      if (member.is_bot) continue;
      await handleJoin(services, ctx.chat, { id: member.id, is_bot: member.is_bot }, null, "direct_add");
    }
  });

  // ---------------------------------------------------------- join requests
  bot.on("chat_join_request", async (ctx) => {
    await handleJoinRequest(services, ctx.chatJoinRequest);
  });

  // -------------------------------------------------------- /verify command
  bot.command("verify", async (ctx) => {
    if (!ctx.chat) return;

    if (ctx.chat.type === "private") {
      const target = Number((ctx.match ?? "").toString().trim());
      if (!Number.isFinite(target) || target === 0) {
        await ctx.reply(
          [
            `${b("VANGUARD")} · ${escapeHtml("VERIFY")}`,
            DIVIDER,
            "Use /verify inside the group, or open your access card and tap Verify.",
          ].join("\n"),
          { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
        );
        return;
      }
      const { flowChat } = await resolveChat({ id: target, type: "supergroup" });
      await runVerificationFlow(services, {
        chat: flowChat,
        userId: ctx.from!.id,
        isDirectChat: true,
        trigger: "button",
      });
      return;
    }

    if (!GROUP_TYPES.has(ctx.chat.type)) return;
    const { flowChat } = await resolveChat(ctx.chat);
    await runVerificationFlow(services, {
      chat: flowChat,
      userId: ctx.from!.id,
      threadId: ctx.message?.message_thread_id ?? null,
      isDirectChat: false,
      trigger: "button",
    });
  });

  // ------------------------------------------------------ gate callbacks
  bot.callbackQuery(/^v:(-?\d+):(check|share|refs)$/, async (ctx) => {
    const [, rawChatId, action] = ctx.match;
    const chatId = Number(rawChatId);
    const userId = ctx.from.id;
    await gateway.answerCallback(ctx.callbackQuery.id, "", false);

    const record = await chats.get(chatId);
    if (!record) {
      await ctx.reply(errorCard("This community is no longer configured."), {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      });
      return;
    }

    const settings = parseSettings(record.settings);
    const flowChat: FlowChat = {
      id: record.id,
      title: record.title,
      username: record.username,
      settings,
    };

    if (action === "check") {
      await runVerificationFlow(services, {
        chat: flowChat,
        userId,
        isDirectChat: false,
        callbackQueryId: ctx.callbackQuery.id,
        trigger: "button",
      });
      return;
    }

    const { evaluation } = await services.verification.evaluateOnly({
      chatId,
      userId,
      settings,
      trigger: "button",
    });

    if (action === "share") {
      const link = await services.invites.linkFor(chatId, userId);
      const text = [
        `${b("VANGUARD")} · ${escapeHtml("INVITE LINK")}`,
        DIVIDER,
        link ? `<code>${escapeHtml(link)}</code>` : "Invite link is unavailable. Contact an administrator.",
        "",
        `${escapeHtml("CONFIRMED")} ${code(evaluation.invitesConfirmed)}${
          evaluation.invitesRequired > 0 ? ` / ${code(evaluation.invitesRequired)}` : ""
        }`,
        `${escapeHtml("UNDER REVIEW")} ${code(evaluation.invitesPending)}`,
        "",
        muted("Every member who joins through this link is credited to you once the review window passes."),
      ].join("\n");
      await deliverCard(
        services,
        {
          chatId,
          userId,
          chatTitle: chatTitleFor(record),
          settings,
          isDirectChat: false,
        },
        {
          text,
          keyboard: gateKeyboard({
            chatId,
            evaluation,
            inviteLinkAvailable: false,
            consoleUrl: services.consoleUrl,
          }),
          callbackQueryId: ctx.callbackQuery.id,
        },
      );
      return;
    }

    const rows = await referrals.listByInviter(chatId, userId, 15);
    const table = rows.length
      ? rows.map((row) => `${String(row.status).toUpperCase().padEnd(9)} ${row.invitee_id}`).join("\n")
      : "No referrals recorded yet.";
    const text = [
      `${b("VANGUARD")} · ${escapeHtml("REFERRAL STATUS")}`,
      DIVIDER,
      `<pre>${escapeHtml(table)}</pre>`,
      "",
      muted("Referrals marked REVERTED left before the review window closed and do not count."),
    ].join("\n");

    await deliverCard(
      services,
      {
        chatId,
        userId,
        chatTitle: chatTitleFor(record),
        settings,
        isDirectChat: false,
      },
      {
        text,
        keyboard: gateKeyboard({
          chatId,
          evaluation,
          inviteLinkAvailable: evaluation.invitesRequired > 0,
          consoleUrl: services.consoleUrl,
        }),
        callbackQueryId: ctx.callbackQuery.id,
      },
    );
  });
}

export async function handleJoin(
  services: AppServices,
  chat: { id: number; type: string; title?: string; username?: string },
  user: { id: number; is_bot?: boolean },
  invite: { invite_link: string; name?: string } | null,
  fallbackSource: "invite" | "direct_add",
): Promise<void> {
  const { gateway } = services;
  if (user.is_bot) return;
  const { settings, flowChat } = await resolveChat(chat);

  if (await accessRepo.isBlocked(chat.id, user.id)) {
    await gateway.restrict(chat.id, user.id);
    return;
  }

  if (settings.minUserId > 0 && user.id < settings.minUserId) {
    await members.ensureJoin({ chatId: chat.id, userId: user.id, source: fallbackSource });
    await deliverCard(
      services,
      { chatId: chat.id, userId: user.id, chatTitle: chatTitleFor(chat), settings, isDirectChat: false },
      { text: suspiciousCard() },
    );
    return;
  }

  const raid = await services.raid.recordJoin(chat.id);
  if (raid.raid && settings.antiRaid) {
    await services.raid.enableRaidMode(chat.id);
    await analytics.bump(chat.id, "raids");
    await events.emit({ chatId: chat.id, kind: "raid_detected", payload: { joins: raid.joins } });
    if (await services.cache.acquireLock(`raid-alert:${chat.id}`, 900)) {
      await gateway.send(
        chat.id,
        [
          `${b("VANGUARD")} · ${escapeHtml("SECURITY")}`,
          DIVIDER,
          `Join velocity reached ${b(String(raid.joins))} within ${code(settings.raidWindowSeconds)} seconds. Raid mode is active for 15 minutes and automatic approvals are paused.`,
        ].join("\n"),
        { silent: false },
      );
    }
    logger().warn({ chatId: chat.id, joins: raid.joins }, "raid signal detected");
  }

  let inviterId: number | null = null;
  if (invite) {
    const attribution = await services.invites.attribute({
      chatId: chat.id,
      inviteeId: user.id,
      inviteUrl: invite.invite_link,
      inviteName: invite.name ?? null,
    });
    inviterId = attribution.inviterId;
  }

  const existing = await members.ensureJoin({
    chatId: chat.id,
    userId: user.id,
    source: invite ? "invite" : fallbackSource,
    inviterId,
    inviteRef: invite?.name ?? null,
  });

  await analytics.bump(chat.id, "joins");
  await events.emit({
    chatId: chat.id,
    userId: user.id,
    kind: "join",
    payload: { source: invite ? "invite" : fallbackSource, inviterId },
  });

  if (existing.status === "banned") {
    await gateway.restrict(chat.id, user.id);
    return;
  }

  if (settings.muteUntilVerified && existing.status !== "verified") {
    await gateway.restrict(chat.id, user.id);
  }

  await runVerificationFlow(services, {
    chat: flowChat,
    userId: user.id,
    threadId: null,
    isDirectChat: false,
    trigger: "auto",
    silentWhenBypassed: true,
  });
}

async function handleJoinRequest(services: AppServices, request: ChatJoinRequest): Promise<void> {
  const { gateway } = services;
  const chat = request.chat;
  const user = request.from;
  if (!GROUP_TYPES.has(chat.type)) return;

  if (user.is_bot) {
    await gateway.declineJoinRequest(chat.id, user.id);
    return;
  }

  const { settings } = await resolveChat(chat);
  if (await accessRepo.isBlocked(chat.id, user.id)) {
    await gateway.declineJoinRequest(chat.id, user.id);
    return;
  }

  await joinRequests.record({ chatId: chat.id, userId: user.id, queryId: request.query_id ?? null });
  await members.ensureJoin({ chatId: chat.id, userId: user.id, source: "join_request" });
  await events.emit({ chatId: chat.id, userId: user.id, kind: "join_request" });

  if (request.invite_link) {
    const attribution = await services.invites.attribute({
      chatId: chat.id,
      inviteeId: user.id,
      inviteUrl: request.invite_link.invite_link,
      inviteName: request.invite_link.name ?? null,
    });
    if (attribution.inviterId) {
      await members.ensureJoin({
        chatId: chat.id,
        userId: user.id,
        source: "join_request",
        inviterId: attribution.inviterId,
        inviteRef: request.invite_link.name ?? null,
      });
    }
  }

  const outcome = await services.verification.verify({
    chatId: chat.id,
    userId: user.id,
    settings,
    trigger: "join_request",
    cooldownSeconds: 0,
  });

  const target = request.user_chat_id ?? user.id;

  if (outcome.unlocked) {
    const approved = request.query_id
      ? await gateway.answerJoinRequestQuery(request.query_id, "approve")
      : await gateway.approveJoinRequest(chat.id, user.id);
    if (approved) {
      await joinRequests.decide(chat.id, user.id, "approved");
      await gateway.send(target, unlockedCard(chatTitleFor(chat), settings.brandTitle), {
        keyboard: unlockedKeyboard(groupUrl(chat), services.consoleUrl),
      });
    }
    return;
  }

  const delivered = await gateway.send(
    target,
    joinRequestCard({
      chatTitle: chatTitleFor(chat),
      evaluation: outcome.evaluation,
      progress: outcome.progress,
    }),
    {
      keyboard: gateKeyboard({
        chatId: chat.id,
        evaluation: outcome.evaluation,
        inviteLinkAvailable: outcome.evaluation.invitesRequired > 0,
        consoleUrl: services.consoleUrl,
      }),
    },
  );

  if (!delivered.ok) {
    logger().info(
      { chatId: chat.id, userId: user.id, reason: delivered.reason },
      "join request card could not be delivered",
    );
  }
}
