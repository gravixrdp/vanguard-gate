import { InlineKeyboard } from "grammy";
import type { ChatSettings } from "../../domain/settings.js";
import type { GateEvaluation } from "../../domain/types.js";
import { truncate } from "../../telegram/format.js";

export interface GateKeyboardInput {
  chatId: number;
  evaluation: GateEvaluation;
  inviteLinkAvailable: boolean;
  consoleUrl?: string | null;
}

export function gateKeyboard(input: GateKeyboardInput): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  let rows = 0;

  for (const channel of input.evaluation.channels) {
    if (!channel.required || channel.ok || !channel.url) continue;
    keyboard.url(`Join ${truncate(channel.title, 24)}`, channel.url).row();
    rows += 1;
  }

  keyboard.text("Verify access", `v:${input.chatId}:check`).row();
  rows += 1;

  if (input.evaluation.invitesRequired > 0) {
    if (input.inviteLinkAvailable) {
      keyboard.text("Share invite link", `v:${input.chatId}:share`).row();
      rows += 1;
    }
    keyboard.text("Referral status", `v:${input.chatId}:refs`).row();
    rows += 1;
  }

  if (input.consoleUrl) {
    keyboard.webApp("Console", input.consoleUrl).row();
    rows += 1;
  }

  return rows === 0 ? keyboard.text("Verify access", `v:${input.chatId}:check`) : keyboard;
}

export function unlockedKeyboard(chatUrl?: string | null, consoleUrl?: string | null): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (chatUrl) keyboard.url("Open group", chatUrl).row();
  if (consoleUrl) keyboard.webApp("Console", consoleUrl).row();
  return keyboard;
}

export function joinRequestKeyboard(input: GateKeyboardInput): InlineKeyboard {
  return gateKeyboard(input);
}

export function adminPanelKeyboard(chatId: number, consoleUrl?: string | null): InlineKeyboard {
  const keyboard = new InlineKeyboard()
    .text("Gates", `p:${chatId}:gates`)
    .text("Analytics", `p:${chatId}:stats`)
    .row()
    .text("Settings", `p:${chatId}:settings`)
    .text("Members", `p:${chatId}:members`)
    .row()
    .text("Sync members", `p:${chatId}:sync`);
  if (consoleUrl) keyboard.row().webApp("Open console", consoleUrl);
  return keyboard;
}

export function settingsKeyboard(chatId: number, settings: ChatSettings): InlineKeyboard {
  const flag = (value: boolean) => (value ? "ON" : "OFF");
  return new InlineKeyboard()
    .text(`Ephemeral cards: ${flag(settings.ephemeralCards)}`, `p:${chatId}:t:ephemeralCards`)
    .row()
    .text(`DM fallback: ${flag(settings.directMessageFallback)}`, `p:${chatId}:t:directMessageFallback`)
    .row()
    .text(`Mute on join: ${flag(settings.muteUntilVerified)}`, `p:${chatId}:t:muteUntilVerified`)
    .row()
    .text(`Join requests: ${flag(settings.useJoinRequests)}`, `p:${chatId}:t:useJoinRequests`)
    .row()
    .text(`Anti-raid: ${flag(settings.antiRaid)}`, `p:${chatId}:t:antiRaid`)
    .row()
    .text(`Bypass admins: ${flag(settings.bypassAdmins)}`, `p:${chatId}:t:bypassAdmins`)
    .row()
    .text("Gate mode", `p:${chatId}:mode`)
    .row()
    .text("Back to panel", `p:${chatId}:home`);
}

export function modeKeyboard(chatId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text("Channels only", `p:${chatId}:m:channels`)
    .row()
    .text("Invites only", `p:${chatId}:m:invites`)
    .row()
    .text("Channels + invites", `p:${chatId}:m:combined`)
    .row()
    .text("Open access", `p:${chatId}:m:none`)
    .row()
    .text("Back to settings", `p:${chatId}:settings`);
}

export function channelsKeyboard(chatId: number, channels: Array<{ ref: string; title: string }>): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const channel of channels) {
    keyboard.text(`Remove ${truncate(channel.title, 20)}`, `p:${chatId}:chdel:${channel.ref}`).row();
  }
  keyboard.text("Back to panel", `p:${chatId}:home`);
  return keyboard;
}

export function groupsKeyboard(groups: Array<{ id: number; title: string | null }>): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const group of groups) {
    keyboard.text(truncate(group.title ?? String(group.id), 32), `p:${group.id}:home`).row();
  }
  return keyboard;
}

export function statsKeyboard(chatId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text("Refresh", `p:${chatId}:stats`)
    .row()
    .text("Back to panel", `p:${chatId}:home`);
}
