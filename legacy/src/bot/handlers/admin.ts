import type { Bot } from "grammy";
import type { AppServices } from "../../app.js";
import {
  analytics,
  audit,
  chats,
  gateChannels,
  members,
  referrals,
  access as accessRepo,
} from "../../db/repositories.js";
import { parseChannelReference, chatTitleFor } from "../../domain/chat.js";
import { mergeSettings, parseSettings, type ChatSettings } from "../../domain/settings.js";
import { logger } from "../../logger.js";
import { b, code, DIVIDER, escapeHtml, muted, relativeTime } from "../../telegram/format.js";
import type { AppContext } from "../context.js";
import { deliverCard } from "../delivery.js";
import { runVerificationFlow } from "../flows.js";
import { isChatAdmin, parseLeadingInt } from "../guards.js";
import { adminPanelCard, channelManagerCard, errorCard, helpCard, settingsCard, statsCard } from "../views/cards.js";
import {
  adminPanelKeyboard,
  channelsKeyboard,
  groupsKeyboard,
  modeKeyboard,
  settingsKeyboard,
  statsKeyboard,
} from "../views/keyboards.js";

const TOGGLE_KEYS = new Set([
  "ephemeralCards",
  "directMessageFallback",
  "muteUntilVerified",
  "useJoinRequests",
  "antiRaid",
  "bypassAdmins",
]);

async function loadSettings(chatId: number): Promise<{ settings: ChatSettings; record: NonNullable<Awaited<ReturnType<typeof chats.get>>> } | null> {
  const record = await chats.get(chatId);
  if (!record) return null;
  return { settings: parseSettings(record.settings), record };
}

async function saveSettings(chatId: number, settings: ChatSettings, actorId: number, action: string): Promise<void> {
  await chats.updateSettings(chatId, settings);
  await audit.log({ chatId, actorId, action, meta: settings as unknown as Record<string, unknown> });
}

export async function renderPanel(
  services: AppServices,
  ctx: AppContext,
  chatId: number,
  options: { callbackQueryId?: string; replace?: boolean } = {},
): Promise<void> {
  const loaded = await loadSettings(chatId);
  if (!loaded) {
    await ctx.reply(errorCard("This community is not registered yet. Add the bot to the group first."), {
      parse_mode: "HTML",
    });
    return;
  }
  const { settings, record } = loaded;
  const stats = await members.stats(chatId);
  const channels = await gateChannels.list(chatId);
  const conversion = stats.total > 0 ? stats.verified / stats.total : 0;

  const text = adminPanelCard({
    chatTitle: chatTitleFor(record),
    chatId,
    settings,
    stats: { total: stats.total, pending: stats.pending, verified: stats.verified },
    channels: channels.map((channel) => ({ title: channel.title ?? channel.channel_ref, ok: channel.is_active })),
    conversion,
  });

  await deliverCard(
    services,
    {
      chatId,
      userId: ctx.from!.id,
      chatTitle: chatTitleFor(record),
      settings,
      isDirectChat: ctx.chat?.type === "private",
    },
    {
      text,
      keyboard: adminPanelKeyboard(chatId, services.consoleUrl),
      callbackQueryId: options.callbackQueryId,
      replaceCallbackMessage: options.replace ?? true,
    },
  );
}

async function renderStats(services: AppServices, ctx: AppContext, chatId: number, callbackQueryId?: string): Promise<void> {
  const loaded = await loadSettings(chatId);
  if (!loaded) return;
  const [totals, series, leaderboard] = await Promise.all([
    analytics.totals(chatId, 30),
    analytics.series(chatId, 14),
    referrals.leaderboard(chatId, 8),
  ]);

  await deliverCard(
    services,
    {
      chatId,
      userId: ctx.from!.id,
      chatTitle: chatTitleFor(loaded.record),
      settings: loaded.settings,
      isDirectChat: ctx.chat?.type === "private",
    },
    {
      text: statsCard({
        chatTitle: chatTitleFor(loaded.record),
        totals,
        series,
        leaderboard: leaderboard.map((entry) => ({ userId: entry.inviter_id, total: entry.total })),
        days: 30,
      }),
      keyboard: statsKeyboard(chatId),
      callbackQueryId,
    },
  );
}

async function renderGates(services: AppServices, ctx: AppContext, chatId: number, callbackQueryId?: string): Promise<void> {
  const loaded = await loadSettings(chatId);
  if (!loaded) return;
  const channels = await gateChannels.list(chatId, false);
  await deliverCard(
    services,
    {
      chatId,
      userId: ctx.from!.id,
      chatTitle: chatTitleFor(loaded.record),
      settings: loaded.settings,
      isDirectChat: ctx.chat?.type === "private",
    },
    {
      text: channelManagerCard(
        chatTitleFor(loaded.record),
        channels.map((channel) => ({ ref: channel.channel_ref, title: channel.title ?? channel.channel_ref })),
      ),
      keyboard: channelsKeyboard(
        chatId,
        channels.map((channel) => ({ ref: channel.channel_ref, title: channel.title ?? channel.channel_ref })),
      ),
      callbackQueryId,
    },
  );
}

async function renderSettings(services: AppServices, ctx: AppContext, chatId: number, callbackQueryId?: string): Promise<void> {
  const loaded = await loadSettings(chatId);
  if (!loaded) return;
  const channels = await gateChannels.list(chatId);
  await deliverCard(
    services,
    {
      chatId,
      userId: ctx.from!.id,
      chatTitle: chatTitleFor(loaded.record),
      settings: loaded.settings,
      isDirectChat: ctx.chat?.type === "private",
    },
    {
      text: settingsCard(chatTitleFor(loaded.record), loaded.settings, channels.length),
      keyboard: settingsKeyboard(chatId, loaded.settings),
      callbackQueryId,
    },
  );
}

async function renderMembers(services: AppServices, ctx: AppContext, chatId: number, callbackQueryId?: string): Promise<void> {
  const loaded = await loadSettings(chatId);
  if (!loaded) return;
  const [stats, pending, top] = await Promise.all([
    members.stats(chatId),
    members.listPending(chatId, 8),
    referrals.leaderboard(chatId, 5),
  ]);

  const pendingLines = pending.length
    ? pending.map((member) => `${member.user_id}  ${relativeTime(member.joined_at)}`).join("\n")
    : "none";
  const topLines = top.length ? top.map((row) => `${row.inviter_id}  ${row.total}`).join("\n") : "none";

  const text = [
    `${b("VANGUARD")} · ${escapeHtml("MEMBERS")}`,
    DIVIDER,
    `${b(chatTitleFor(loaded.record))}`,
    "",
    `<pre>Total      ${String(stats.total).padStart(5, " ")}\nVerified   ${String(stats.verified).padStart(5, " ")}\nPending    ${String(stats.pending).padStart(5, " ")}\nBanned     ${String(stats.banned).padStart(5, " ")}</pre>`,
    "",
    `${escapeHtml("AWAITING VERIFICATION")}`,
    `<pre>${escapeHtml(pendingLines)}</pre>`,
    "",
    `${escapeHtml("TOP INVITERS")}`,
    `<pre>${escapeHtml(topLines)}</pre>`,
  ].join("\n");

  await deliverCard(
    services,
    {
      chatId,
      userId: ctx.from!.id,
      chatTitle: chatTitleFor(loaded.record),
      settings: loaded.settings,
      isDirectChat: ctx.chat?.type === "private",
    },
    { text, keyboard: adminPanelKeyboard(chatId, services.consoleUrl), callbackQueryId },
  );
}

export function registerAdminHandlers(bot: Bot<AppContext>, services: AppServices): void {
  // ---------------------------------------------------------------- /start
  bot.command("start", async (ctx) => {
    const payload = (ctx.match ?? "").toString().trim();
    const chatMatch = payload.match(/^(?:verify|panel)_(-?\d+)$/);
    if (chatMatch?.[1]) {
      const chatId = Number(chatMatch[1]);
      if (payload.startsWith("panel")) {
        if (await isChatAdmin(services, chatId, ctx.from.id)) {
          await renderPanel(services, ctx, chatId);
        } else {
          await ctx.reply(errorCard("Administrator rights are required to open the control panel."), {
            parse_mode: "HTML",
          });
        }
        return;
      }
      const record = await chats.get(chatId);
      if (!record) return;
      await runVerificationFlow(services, {
        chat: {
          id: record.id,
          title: record.title,
          username: record.username,
          settings: parseSettings(record.settings),
        },
        userId: ctx.from.id,
        isDirectChat: true,
        trigger: "button",
      });
      return;
    }

    const text = [
      `${b("VANGUARD")} · ${escapeHtml("ACCESS CONTROL")}`,
      DIVIDER,
      `${b("Private console")}`,
      "",
      "This chat delivers your access cards, invite links and verification status for every community protected by Vanguard.",
      "",
      muted("Add the bot to a group and grant administrator rights to enable access control."),
    ].join("\n");
    await ctx.reply(text, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
  });

  bot.command("help", async (ctx) => {
    await ctx.reply(helpCard(bot.botInfo.username ?? null), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  // ---------------------------------------------------------------- /panel
  bot.command("panel", async (ctx) => {
    if (!ctx.chat) return;
    if (ctx.chat.type === "private") {
      const all = await chats.listActive();
      const owned = [];
      for (const record of all.slice(0, 20)) {
        if (await isChatAdmin(services, record.id, ctx.from.id)) owned.push({ id: record.id, title: record.title });
      }
      if (owned.length === 0) {
        await ctx.reply(
          [
            `${b("VANGUARD")} · ${escapeHtml("CONTROL PANEL")}`,
            DIVIDER,
            "No communities are available for this account yet.",
            "",
            muted("Add the bot to a group and grant administrator rights."),
          ].join("\n"),
          { parse_mode: "HTML" },
        );
        return;
      }
      await ctx.reply(
        [
          `${b("VANGUARD")} · ${escapeHtml("CONTROL PANEL")}`,
          DIVIDER,
          "Select a community to manage.",
        ].join("\n"),
        {
          parse_mode: "HTML",
          reply_markup: groupsKeyboard(owned),
          link_preview_options: { is_disabled: true },
        },
      );
      return;
    }
    if (!(await isChatAdmin(services, ctx.chat.id, ctx.from.id))) return;
    await chats.ensure({ id: ctx.chat.id, kind: ctx.chat.type, title: ctx.chat.title ?? null });
    await renderPanel(services, ctx, ctx.chat.id);
  });

  // ---------------------------------------------------------------- /stats
  bot.command("stats", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = ctx.chat.type === "private" ? Number((ctx.match ?? "").toString().trim()) : ctx.chat.id;
    if (!Number.isFinite(chatId) || !(await isChatAdmin(services, chatId, ctx.from.id))) return;
    await renderStats(services, ctx, chatId);
  });

  // ---------------------------------------------------------------- /gates
  bot.command("gates", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = ctx.chat.type === "private" ? Number((ctx.match ?? "").toString().trim()) : ctx.chat.id;
    if (!Number.isFinite(chatId) || !(await isChatAdmin(services, chatId, ctx.from.id))) return;
    await renderGates(services, ctx, chatId);
  });

  // ----------------------------------------------------------- /addchannel
  bot.command("addchannel", async (ctx) => {
    if (!ctx.chat) return;
    if (ctx.chat.type === "private") {
      await ctx.reply(
        errorCard("Run /addchannel inside the group you protect, for example /addchannel @mychannel."),
        { parse_mode: "HTML" },
      );
      return;
    }
    const chatId = ctx.chat.id;
    if (!(await isChatAdmin(services, chatId, ctx.from.id))) return;
    const arg = (ctx.match ?? "").toString().trim();
    if (!arg) {
      await ctx.reply(errorCard("Usage: /addchannel @channel, a channel id, or an invite link."), {
        parse_mode: "HTML",
      });
      return;
    }

    const parsed = parseChannelReference(arg);
    if (!parsed) {
      await ctx.reply(errorCard("That channel reference is not valid."), { parse_mode: "HTML" });
      return;
    }

    try {
      const target = await services.gateway.getChat(parsed.channelId ?? parsed.ref);
      if (target.type !== "channel") {
        await ctx.reply(errorCard("Only channels can be used as gate requirements."), { parse_mode: "HTML" });
        return;
      }

      const membership = await services.gateway.getChatMember(target.id, bot.botInfo.id);
      if (!["administrator", "creator"].includes(membership.status)) {
        await ctx.reply(
          errorCard("The bot must be an administrator in that channel before it can verify membership."),
          { parse_mode: "HTML" },
        );
        return;
      }

      const ref = target.username ? `@${target.username}` : String(target.id);
      const inviteUrl =
        target.username ? `https://t.me/${target.username}` : await services.gateway.createInviteLink(target.id, "vanguard-gate");
      if (!inviteUrl) {
        await ctx.reply(errorCard("No invite link could be created for that private channel."), {
          parse_mode: "HTML",
        });
        return;
      }

      await gateChannels.add({
        chatId,
        channelRef: ref,
        channelId: target.id,
        title: target.title ?? ref,
        inviteUrl,
      });
      await audit.log({ chatId, actorId: ctx.from.id, action: "channel.added", target: ref });

      await ctx.reply(
        [
          `${b("VANGUARD")} · ${escapeHtml("GATE UPDATED")}`,
          DIVIDER,
          `${escapeHtml("Channel")} ${b(target.title ?? ref)}`,
          `${escapeHtml("Reference")} ${code(ref)}`,
          "",
          muted("Members without a subscription are muted and receive an access card on join."),
        ].join("\n"),
        { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
      );
    } catch (error) {
      logger().warn({ err: error, chatId }, "addchannel failed");
      await ctx.reply(errorCard("That channel could not be resolved. Check the username or add the bot there first."), {
        parse_mode: "HTML",
      });
    }
  });

  // ---------------------------------------------------------- /setinvites
  bot.command("setinvites", async (ctx) => {
    if (!ctx.chat) return;
    const parts = (ctx.match ?? "").toString().trim().split(/\s+/).filter(Boolean);
    const chatId = ctx.chat.type === "private" ? Number(parts.shift()) : ctx.chat.id;
    const value = parseLeadingInt(parts[0], 0, 100);
    if (!Number.isFinite(chatId) || !(await isChatAdmin(services, chatId, ctx.from.id))) return;
    if (value === null) {
      await ctx.reply(errorCard("Usage: /setinvites <0-100>"), { parse_mode: "HTML" });
      return;
    }
    const loaded = await loadSettings(chatId);
    if (!loaded) return;
    const next = mergeSettings(loaded.settings, {
      inviteRequirement: value,
      gateMode:
        value === 0
          ? loaded.settings.gateMode === "combined"
            ? "channels"
            : loaded.settings.gateMode === "invites"
              ? "none"
              : loaded.settings.gateMode
          : loaded.settings.gateMode === "none" || loaded.settings.gateMode === "channels"
            ? "combined"
            : loaded.settings.gateMode,
    });
    await saveSettings(chatId, next, ctx.from.id, "settings.invites");
    await renderSettings(services, ctx, chatId);
  });

  bot.command("mode", async (ctx) => {
    if (!ctx.chat) return;
    const parts = (ctx.match ?? "").toString().trim().split(/\s+/).filter(Boolean);
    const chatId = ctx.chat.type === "private" ? Number(parts.shift()) : ctx.chat.id;
    const mode = parts[0];
    if (!Number.isFinite(chatId) || !(await isChatAdmin(services, chatId, ctx.from.id))) return;
    if (!mode || !["channels", "invites", "combined", "none"].includes(mode)) {
      await ctx.reply(errorCard("Usage: /mode channels|invites|combined|none"), { parse_mode: "HTML" });
      return;
    }
    const loaded = await loadSettings(chatId);
    if (!loaded) return;
    await saveSettings(
      chatId,
      mergeSettings(loaded.settings, { gateMode: mode as ChatSettings["gateMode"] }),
      ctx.from.id,
      "settings.mode",
    );
    await renderSettings(services, ctx, chatId);
  });

  // ------------------------------------------------------------ /whitelist
  bot.command(["whitelist", "unwhitelist"], async (ctx) => {
    if (!ctx.chat) return;
    const parts = (ctx.match ?? "").toString().trim().split(/\s+/).filter(Boolean);
    const chatId = ctx.chat.type === "private" ? Number(parts.shift()) : ctx.chat.id;
    if (!Number.isFinite(chatId) || !(await isChatAdmin(services, chatId, ctx.from.id))) return;

    let userId = Number(parts[0]);
    if (!Number.isFinite(userId)) {
      const reply = ctx.message?.reply_to_message?.from?.id;
      if (!reply) {
        await ctx.reply(errorCard("Usage: /whitelist <user id> or reply to a member."), { parse_mode: "HTML" });
        return;
      }
      userId = reply;
    }

    if (ctx.message?.text?.startsWith("/unwhitelist")) {
      const removed = await accessRepo.removeWhitelist(chatId, userId);
      await ctx.reply(
        `${b("VANGUARD")} · ${escapeHtml(removed ? "WHITELIST UPDATED" : "NOT FOUND")}\n\n${escapeHtml(
          removed ? "The member is now subject to the gates again." : "That member was not whitelisted.",
        )}`,
        { parse_mode: "HTML" },
      );
      return;
    }

    await accessRepo.addWhitelist(chatId, userId, ctx.from.id, "manual");
    await members.markVerified(chatId, userId);
    await services.gateway.unrestrict(chatId, userId);
    await ctx.reply(
      `${b("VANGUARD")} · ${escapeHtml("WHITELIST UPDATED")}\n\n${escapeHtml(`Member ${userId} now bypasses every gate.`)}`,
      { parse_mode: "HTML" },
    );
  });

  bot.command("sync", async (ctx) => {
    if (!ctx.chat) return;
    const chatId = ctx.chat.type === "private" ? Number((ctx.match ?? "").toString().trim()) : ctx.chat.id;
    if (!Number.isFinite(chatId) || !(await isChatAdmin(services, chatId, ctx.from.id))) return;
    const loaded = await loadSettings(chatId);
    if (!loaded) return;
    const result = await services.verification.sweepPending(chatId, loaded.settings, 100);
    await ctx.reply(
      [
        `${b("VANGUARD")} · ${escapeHtml("SYNC COMPLETE")}`,
        DIVIDER,
        `${escapeHtml("Checked")} ${code(result.checked)}`,
        `${escapeHtml("Unlocked")} ${code(result.unlocked)}`,
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  // ------------------------------------------------------- panel callbacks
  bot.callbackQuery(/^p:(-?\d+):(.+)$/, async (ctx) => {
    const [, rawChatId, action = ""] = ctx.match;
    const chatId = Number(rawChatId);
    await services.gateway.answerCallback(ctx.callbackQuery.id, "", false);

    if (!(await isChatAdmin(services, chatId, ctx.from.id))) {
      await ctx.reply(errorCard("Administrator rights are required for this action."), { parse_mode: "HTML" });
      return;
    }

    if (action === "home") {
      await renderPanel(services, ctx, chatId, { callbackQueryId: ctx.callbackQuery.id });
      return;
    }
    if (action === "stats") {
      await renderStats(services, ctx, chatId, ctx.callbackQuery.id);
      return;
    }
    if (action === "gates") {
      await renderGates(services, ctx, chatId, ctx.callbackQuery.id);
      return;
    }
    if (action === "settings") {
      await renderSettings(services, ctx, chatId, ctx.callbackQuery.id);
      return;
    }
    if (action === "members") {
      await renderMembers(services, ctx, chatId, ctx.callbackQuery.id);
      return;
    }
    if (action === "mode") {
      await deliverCard(
        services,
        {
          chatId,
          userId: ctx.from.id,
          chatTitle: "Gate mode",
          settings: await currentSettings(chatId),
          isDirectChat: ctx.chat?.type === "private",
        },
        {
          text: `${b("VANGUARD")} · ${escapeHtml("GATE MODE")}\n${DIVIDER}\nChoose how members earn access.`,
          keyboard: modeKeyboard(chatId),
          callbackQueryId: ctx.callbackQuery.id,
        },
      );
      return;
    }
    if (action === "sync") {
      const loaded = await loadSettings(chatId);
      if (!loaded) return;
      const result = await services.verification.sweepPending(chatId, loaded.settings, 100);
      await deliverCard(
        services,
        {
          chatId,
          userId: ctx.from.id,
          chatTitle: chatTitleFor(loaded.record),
          settings: loaded.settings,
          isDirectChat: ctx.chat?.type === "private",
        },
        {
          text: [
            `${b("VANGUARD")} · ${escapeHtml("SYNC COMPLETE")}`,
            DIVIDER,
            `${escapeHtml("Checked")} ${code(result.checked)}`,
            `${escapeHtml("Unlocked")} ${code(result.unlocked)}`,
          ].join("\n"),
          keyboard: adminPanelKeyboard(chatId, services.consoleUrl),
          callbackQueryId: ctx.callbackQuery.id,
        },
      );
      return;
    }

    if (action.startsWith("t:")) {
      const key = action.slice(2);
      if (!TOGGLE_KEYS.has(key)) return;
      const loaded = await loadSettings(chatId);
      if (!loaded) return;
      const current = loaded.settings[key as keyof ChatSettings] as boolean;
      const next = mergeSettings(loaded.settings, { [key]: !current } as Partial<ChatSettings>);
      await saveSettings(chatId, next, ctx.from.id, `settings.toggle.${key}`);
      await renderSettings(services, ctx, chatId, ctx.callbackQuery.id);
      return;
    }

    if (action.startsWith("m:")) {
      const mode = action.slice(2);
      if (!["channels", "invites", "combined", "none"].includes(mode)) return;
      const loaded = await loadSettings(chatId);
      if (!loaded) return;
      await saveSettings(
        chatId,
        mergeSettings(loaded.settings, { gateMode: mode as ChatSettings["gateMode"] }),
        ctx.from.id,
        "settings.mode",
      );
      await renderSettings(services, ctx, chatId, ctx.callbackQuery.id);
      return;
    }

    if (action.startsWith("chdel:")) {
      const ref = action.slice("chdel:".length);
      const removed = await gateChannels.remove(chatId, ref);
      await audit.log({ chatId, actorId: ctx.from.id, action: "channel.removed", target: ref });
      logger().info({ chatId, ref, removed }, "gate channel removed");
      await renderGates(services, ctx, chatId, ctx.callbackQuery.id);
    }
  });
}

async function currentSettings(chatId: number): Promise<ChatSettings> {
  const loaded = await loadSettings(chatId);
  return loaded?.settings ?? parseSettings({});
}
