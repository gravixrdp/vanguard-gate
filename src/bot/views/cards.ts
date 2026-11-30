import type { ChatSettings } from "../../domain/settings.js";
import type { GateEvaluation } from "../../domain/types.js";
import type { GateProgress } from "../../core/gate-engine.js";
import { b, DIVIDER, escapeHtml, muted, percent, truncate } from "../../telegram/format.js";

export interface GateCardInput {
  brandTitle?: string | null;
  chatTitle: string;
  evaluation: GateEvaluation;
  progress: GateProgress;
  settings: ChatSettings;
  inviteLinkAvailable: boolean;
}

export function gateCard(input: GateCardInput): string {
  const { evaluation, progress } = input;
  const lines: string[] = [
    `${b((input.brandTitle ?? "Vanguard").toUpperCase())} · ${escapeHtml("ACCESS CONTROL")}`,
    DIVIDER,
    `${b("Access is paused")}`,
    "",
    `Your access to ${b(input.chatTitle)} stays limited until every requirement below is complete. Only you can see this message.`,
  ];

  if (progress.channelsTotal > 0) {
    const rows = evaluation.channels
      .filter((channel) => channel.required)
      .map((channel) => {
        const title = truncate(channel.title, 20).padEnd(20, " ");
        return `${escapeHtml(title)} ${channel.ok ? "COMPLETE" : "PENDING "}`;
      });
    lines.push(
      "",
      `${escapeHtml("CHANNEL SUBSCRIPTION")} · ${b(String(progress.channelsDone))} of ${escapeHtml(String(progress.channelsTotal))}`,
      `<pre>${rows.join("\n")}</pre>`,
    );
  }

  if (evaluation.invitesRequired > 0) {
    lines.push(
      "",
      `${escapeHtml("INVITE REQUIREMENT")} · ${b(String(evaluation.invitesConfirmed))} of ${escapeHtml(String(evaluation.invitesRequired))}`,
      `<pre>${`Confirmed      ${String(evaluation.invitesConfirmed).padStart(3, " ")}\nUnder review   ${String(evaluation.invitesPending).padStart(3, " ")}`}</pre>`,
    );
  }

  lines.push("", `${escapeHtml("TOTAL PROGRESS")} · ${b(percent(progress.stepsDone, progress.stepsTotal || 1))}`);

  const footer = input.inviteLinkAvailable
    ? "Tap Verify to re-run every check. Use Share link to invite members and earn referral credit."
    : "Tap Verify to re-run every check in real time.";
  lines.push("", muted(footer));
  return lines.join("\n");
}

export function unlockedCard(chatTitle: string, brandTitle?: string | null): string {
  return [
    `${b((brandTitle ?? "Vanguard").toUpperCase())} · ${escapeHtml("ACCESS CONTROL")}`,
    DIVIDER,
    `${b("Access granted")}`,
    "",
    `All requirements are complete. Your access to ${b(chatTitle)} is now unrestricted.`,
    "",
    muted("This confirmation is visible only to you."),
  ].join("\n");
}

export function throttledCard(): string {
  return [
    `${b("VANGUARD")} · ${escapeHtml("ACCESS CONTROL")}`,
    DIVIDER,
    `${b("Please wait")}`,
    "",
    "A verification is already running. Try again in a few seconds.",
  ].join("\n");
}

export function bypassCard(chatTitle: string, reason: string | null): string {
  const label =
    reason === "admin"
      ? "Administrator access"
      : reason === "whitelist"
        ? "Whitelisted member"
        : reason === "linked_channel"
          ? "Linked channel subscriber"
          : "Open access";
  return [
    `${b("VANGUARD")} · ${escapeHtml("ACCESS CONTROL")}`,
    DIVIDER,
    `${b(label)}`,
    "",
    `You already have full access to ${b(chatTitle)}. No further steps are required.`,
  ].join("\n");
}

export interface JoinRequestCardInput {
  chatTitle: string;
  evaluation: GateEvaluation;
  progress: GateProgress;
}

export function joinRequestCard(input: JoinRequestCardInput): string {
  return [
    `${b("VANGUARD")} · ${escapeHtml("JOIN REQUEST")}`,
    DIVIDER,
    `${b("Request received")}`,
    "",
    `Your request to join ${b(input.chatTitle)} is queued. Complete the requirements below and it is approved automatically.`,
    "",
    `${escapeHtml("PROGRESS")} · ${b(percent(input.progress.stepsDone, input.progress.stepsTotal || 1))}`,
    "",
    muted("This chat is private and is used only for your access steps."),
  ].join("\n");
}

export function suspiciousCard(): string {
  return [
    `${b("VANGUARD")} · ${escapeHtml("ACCESS CONTROL")}`,
    DIVIDER,
    `${b("Account too new")}`,
    "",
    "This account does not meet the minimum account-age policy of this community. Contact an administrator if you believe this is an error.",
  ].join("\n");
}

export interface AdminPanelInput {
  chatTitle: string;
  chatId: number;
  settings: ChatSettings;
  stats: { total: number; pending: number; verified: number };
  channels: Array<{ title: string; ok: boolean }>;
  conversion: number;
}

export function adminPanelCard(input: AdminPanelInput): string {
  const channelLines = input.channels.length
    ? input.channels.map((channel) => `  ${truncate(channel.title, 24)}`).join("\n")
    : "  none configured";
  return [
    `${b("VANGUARD")} · ${escapeHtml("CONTROL PANEL")}`,
    DIVIDER,
    `${b(input.chatTitle)}`,
    muted(`Chat ${input.chatId}`),
    "",
    `${escapeHtml("MEMBERS")}`,
    `<pre>Total      ${String(input.stats.total).padStart(5, " ")}\nVerified   ${String(input.stats.verified).padStart(5, " ")}\nPending    ${String(input.stats.pending).padStart(5, " ")}\nConversion ${String(`${Math.round(input.conversion * 100)}%`).padStart(5, " ")}</pre>`,
    "",
    `${escapeHtml("GATE MODE")} · ${b(input.settings.gateMode.toUpperCase())}`,
    "",
    `${escapeHtml("REQUIRED CHANNELS")}`,
    `<pre>${escapeHtml(channelLines)}</pre>`,
  ].join("\n");
}

export interface StatsCardInput {
  chatTitle: string;
  totals: { joins: number; verified: number; invites: number; leaves: number; declines: number };
  series: Array<{ day: string; joins: number; verified: number }>;
  leaderboard: Array<{ userId: number; total: number }>;
  days: number;
}

function sparkline(series: Array<{ verified: number }>): string {
  const bars = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
  if (series.length === 0) return "no data";
  const max = Math.max(1, ...series.map((point) => point.verified));
  return series
    .map((point) => bars[Math.min(bars.length - 1, Math.round((point.verified / max) * (bars.length - 1)))])
    .join("");
}

export function statsCard(input: StatsCardInput): string {
  const { totals } = input;
  const conversion = totals.joins > 0 ? Math.round((totals.verified / totals.joins) * 100) : 0;
  const leaderboard = input.leaderboard.length
    ? input.leaderboard
        .map((entry, index) => `${String(index + 1).padStart(2, " ")}.  ${String(entry.total).padStart(3, " ")}  invites`)
        .join("\n")
    : "no referrals yet";
  return [
    `${b("VANGUARD")} · ${escapeHtml("ANALYTICS")}`,
    DIVIDER,
    `${b(input.chatTitle)}`,
    muted(`Last ${input.days} days`),
    "",
    `<pre>Joins      ${String(totals.joins).padStart(5, " ")}\nVerified   ${String(totals.verified).padStart(5, " ")}\nConversion ${String(`${conversion}%`).padStart(5, " ")}\nInvites    ${String(totals.invites).padStart(5, " ")}\nLeaves     ${String(totals.leaves).padStart(5, " ")}</pre>`,
    "",
    `${escapeHtml("VERIFICATIONS")}`,
    `<pre>${sparkline(input.series)}</pre>`,
    "",
    `${escapeHtml("TOP INVITERS")}`,
    `<pre>${escapeHtml(leaderboard)}</pre>`,
  ].join("\n");
}

export function settingsCard(chatTitle: string, settings: ChatSettings, channelCount: number): string {
  const onOff = (value: boolean) => (value ? "ON " : "OFF");
  return [
    `${b("VANGUARD")} · ${escapeHtml("SETTINGS")}`,
    DIVIDER,
    `${b(chatTitle)}`,
    "",
    `<pre>Mode            ${settings.gateMode.toUpperCase()}\nEphemeral cards ${onOff(settings.ephemeralCards)}\nDM fallback     ${onOff(settings.directMessageFallback)}\nMute on join    ${onOff(settings.muteUntilVerified)}\nJoin requests   ${onOff(settings.useJoinRequests)}\nAnti-raid       ${onOff(settings.antiRaid)}\nBypass admins   ${onOff(settings.bypassAdmins)}\nChannels        ${String(channelCount).padStart(2, " ")}</pre>`,
    "",
    muted("Changes apply to new joins immediately."),
  ].join("\n");
}

export function channelManagerCard(chatTitle: string, channels: Array<{ ref: string; title: string }>): string {
  const body = channels.length
    ? channels.map((channel, index) => `${index + 1}. ${escapeHtml(channel.title)}  ${muted(channel.ref)}`).join("\n")
    : "No channels configured yet.";
  return [
    `${b("VANGUARD")} · ${escapeHtml("GATE CHANNELS")}`,
    DIVIDER,
    `${b(chatTitle)}`,
    "",
    body,
    "",
    muted("Add a channel with /addchannel @username. The bot must be an administrator in that channel."),
  ].join("\n");
}

export function helpCard(botUsername: string | null): string {
  const commands = [
    "/panel — open the control panel",
    "/stats — analytics for this chat",
    "/gates — manage gate channels",
    "/addchannel @name — add a required channel",
    "/setinvites 3 — require invite referrals",
    "/whitelist <user id> — grant permanent access",
    "/sync — re-run gate checks for pending members",
  ].join("\n");
  return [
    `${b("VANGUARD")} · ${escapeHtml("COMMAND REFERENCE")}`,
    DIVIDER,
    `<pre>${escapeHtml(commands)}</pre>`,
    "",
    muted("Members use /verify inside the group. The command is ephemeral: only the sender sees it."),
    botUsername ? muted(`Bot: @${botUsername}`) : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function errorCard(message: string): string {
  return [
    `${b("VANGUARD")} · ${escapeHtml("REQUEST FAILED")}`,
    DIVIDER,
    escapeHtml(message),
  ].join("\n");
}
