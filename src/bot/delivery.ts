import type { InlineKeyboard } from "grammy";
import type { AppServices } from "../app.js";
import type { ChatSettings } from "../domain/settings.js";
import { logger } from "../logger.js";

export type DeliveryOutcome = "ephemeral" | "direct" | "in_place" | "failed";

export interface DeliveryTarget {
  chatId: number;
  userId: number;
  chatTitle: string;
  settings: ChatSettings;
  threadId?: number | null;
  isDirectChat: boolean;
}

export interface DeliveryContent {
  text: string;
  keyboard?: InlineKeyboard;
  callbackQueryId?: string;
  replaceCallbackMessage?: boolean;
}

/**
 * Ephemeral-first delivery:
 *   group + ephemeral enabled -> message only the receiver can see
 *   group + fallback enabled  -> private message
 *   direct chat               -> normal message
 */
export async function deliverCard(
  services: AppServices,
  target: DeliveryTarget,
  content: DeliveryContent,
): Promise<DeliveryOutcome> {
  const { gateway } = services;

  if (content.callbackQueryId) {
    try {
      const result = await gateway.replyEphemeralToCallback(
        content.callbackQueryId,
        content.text,
        content.keyboard,
        content.replaceCallbackMessage ?? true,
      );
      if (result.ok) return "in_place";
    } catch (error) {
      logger().debug({ err: error }, "callback ephemeral delivery failed");
    }
  }

  if (target.isDirectChat) {
    const result = await gateway.send(target.userId, content.text, { keyboard: content.keyboard });
    return result.ok ? "direct" : "failed";
  }

  if (target.settings.ephemeralCards) {
    const result = await gateway.sendEphemeral(
      { chatId: target.chatId, userId: target.userId, messageThreadId: target.threadId ?? null },
      content.text,
      content.keyboard,
    );
    if (result.ok) return "ephemeral";
    logger().info(
      { chatId: target.chatId, userId: target.userId, reason: result.reason },
      "ephemeral delivery unavailable",
    );
  }

  if (target.settings.directMessageFallback) {
    const result = await gateway.send(target.userId, content.text, { keyboard: content.keyboard });
    if (result.ok) return "direct";
  }

  return "failed";
}

export function directLink(botUsername: string | null, payload: string): string | null {
  if (!botUsername) return null;
  return `https://t.me/${botUsername}?start=${payload}`;
}
