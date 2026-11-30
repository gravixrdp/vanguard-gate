import { Bot } from "grammy";
import { config } from "../config.js";
import { logger } from "../logger.js";
import type { AppServices } from "../app.js";
import type { AppContext } from "./context.js";
import { registerAccessHandlers } from "./handlers/access.js";
import { registerAdminHandlers } from "./handlers/admin.js";
import { errorCard } from "./views/cards.js";

export const ALLOWED_UPDATES = [
  "message",
  "callback_query",
  "chat_member",
  "my_chat_member",
  "chat_join_request",
] as const;

export function createBot(): Bot<AppContext> {
  return new Bot<AppContext>(config().botToken);
}

export function attachHandlers(bot: Bot<AppContext>, services: AppServices): void {
  bot.use(async (ctx, next) => {
    if (!ctx.from) return;
    await next();
  });
  bot.catch(async (error) => {
    const ctx = error.ctx;
    logger().error(
      {
        err: error.error,
        updateId: ctx.update.update_id,
        chatId: ctx.chat?.id,
        userId: ctx.from?.id,
      },
      "unhandled bot error",
    );

    if (ctx.callbackQuery) {
      await services.gateway
        .answerCallback(ctx.callbackQuery.id, "That action failed. Please retry.", true)
        .catch(() => undefined);
      return;
    }
    if (ctx.chat) {
      await ctx
        .reply(errorCard("The request could not be completed. Please retry in a moment."), {
          link_preview_options: { is_disabled: true },
        })
        .catch(() => undefined);
    }
  });

  registerAdminHandlers(bot, services);
  registerAccessHandlers(bot, services);
}

export async function configureBotProfile(bot: Bot<AppContext>, services: AppServices): Promise<void> {
  if (!bot.isInited()) await bot.init();
  await services.gateway.setCommands(
    [
      { command: "start", description: "Open your private access console" },
      { command: "panel", description: "Control panel for your communities" },
      { command: "help", description: "Command reference" },
    ],
    { type: "all_private_chats" },
  );
  await services.gateway.setCommands(
    [
      { command: "verify", description: "Check your access status (private to you)", isEphemeral: true },
      { command: "panel", description: "Open the control panel" },
      { command: "stats", description: "Community analytics" },
      { command: "gates", description: "Manage gate channels" },
      { command: "help", description: "Command reference" },
    ],
    { type: "all_group_chats" },
  );
}
