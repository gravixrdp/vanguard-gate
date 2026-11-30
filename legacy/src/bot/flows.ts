import type { AppServices } from "../app.js";
import type { ChatSettings } from "../domain/settings.js";
import type { MemberStatus } from "../domain/types.js";
import { chatTitleFor, groupUrl } from "../domain/chat.js";
import { deliverCard, type DeliveryTarget } from "./delivery.js";
import { gateCard, throttledCard, unlockedCard } from "./views/cards.js";
import { gateKeyboard, unlockedKeyboard } from "./views/keyboards.js";
import type { VerifyOutcome } from "../services/verification.js";

export interface FlowChat {
  id: number;
  title: string | null;
  username: string | null;
  settings: ChatSettings;
}

export interface FlowParams {
  chat: FlowChat;
  userId: number;
  threadId?: number | null;
  isDirectChat: boolean;
  callbackQueryId?: string;
  replaceCallbackMessage?: boolean;
  trigger: "button" | "auto" | "sweeper" | "join_request";
  silentWhenBypassed?: boolean;
}

export interface FlowResult extends VerifyOutcome {
  delivered: "ephemeral" | "direct" | "in_place" | "failed" | "skipped";
}

export async function runVerificationFlow(
  services: AppServices,
  params: FlowParams,
): Promise<FlowResult> {
  const title = chatTitleFor(params.chat);
  const outcome = await services.verification.verify({
    chatId: params.chat.id,
    userId: params.userId,
    settings: params.chat.settings,
    trigger: params.trigger,
    cooldownSeconds: params.trigger === "auto" || params.trigger === "sweeper" ? 0 : undefined,
  });

  const target: DeliveryTarget = {
    chatId: params.chat.id,
    userId: params.userId,
    chatTitle: title,
    settings: params.chat.settings,
    threadId: params.threadId ?? null,
    isDirectChat: params.isDirectChat,
  };

  if (outcome.throttled) {
    const delivered = await deliverCard(services, target, {
      text: throttledCard(),
      callbackQueryId: params.callbackQueryId,
      replaceCallbackMessage: params.replaceCallbackMessage,
    });
    return { ...outcome, delivered };
  }

  if (outcome.unlocked) {
    if (outcome.evaluation.bypassed && params.silentWhenBypassed) {
      return { ...outcome, delivered: "skipped" };
    }
    const delivered = await deliverCard(services, target, {
      text: unlockedCard(title, params.chat.settings.brandTitle),
      keyboard: unlockedKeyboard(groupUrl(params.chat), services.consoleUrl),
      callbackQueryId: params.callbackQueryId,
      replaceCallbackMessage: params.replaceCallbackMessage,
    });
    return { ...outcome, delivered };
  }

  const delivered = await deliverCard(services, target, {
    text: gateCard({
      brandTitle: params.chat.settings.brandTitle,
      chatTitle: title,
      evaluation: outcome.evaluation,
      progress: outcome.progress,
      settings: params.chat.settings,
      inviteLinkAvailable: outcome.evaluation.invitesRequired > 0,
    }),
    keyboard: gateKeyboard({
      chatId: params.chat.id,
      evaluation: outcome.evaluation,
      inviteLinkAvailable: outcome.evaluation.invitesRequired > 0,
      consoleUrl: services.consoleUrl,
    }),
    callbackQueryId: params.callbackQueryId,
    replaceCallbackMessage: params.replaceCallbackMessage,
  });

  return { ...outcome, delivered };
}

export function memberIsActive(status: MemberStatus): boolean {
  return status === "pending" || status === "verified";
}
