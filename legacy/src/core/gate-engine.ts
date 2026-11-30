import type { GateEvaluation, ChannelCheck } from "../domain/types.js";
import type { ChatSettings } from "../domain/settings.js";

export interface GateChannelInput {
  ref: string;
  title: string;
  url: string | null;
  isMember: boolean;
  required?: boolean;
}

export interface GateInput {
  settings: ChatSettings;
  channels: GateChannelInput[];
  invites: { confirmed: number; pending: number };
  bypass: { admin: boolean; whitelist: boolean; linkedChannel: boolean };
}

/**
 * Pure evaluation of the access contract for one member.
 * No I/O: every signal (membership, invite counters, bypass flags) is injected,
 * which keeps the rule set deterministic and easy to test.
 */
export function evaluateGate(input: GateInput): GateEvaluation {
  const { settings, bypass } = input;

  const channels: ChannelCheck[] = input.channels.map((channel) => ({
    ref: channel.ref,
    title: channel.title,
    url: channel.url,
    ok: channel.isMember,
    required: channel.required !== false,
  }));

  const requiredChannels = channels.filter((channel) => channel.required);
  const channelsOk =
    settings.gateMode === "channels" || settings.gateMode === "combined"
      ? requiredChannels.every((channel) => channel.ok)
      : true;

  const invitesRequired =
    settings.gateMode === "invites" || settings.gateMode === "combined" ? settings.inviteRequirement : 0;
  const invitesOk = input.invites.confirmed >= invitesRequired;

  let bypassReason: GateEvaluation["bypassReason"] = null;
  if (bypass.admin && settings.bypassAdmins) bypassReason = "admin";
  else if (bypass.whitelist && settings.bypassWhitelist) bypassReason = "whitelist";
  else if (bypass.linkedChannel && settings.bypassLinkedChannel) bypassReason = "linked_channel";
  else if (settings.gateMode === "none" && invitesRequired === 0) bypassReason = "open";

  const satisfied = bypassReason !== null || (channelsOk && invitesOk);

  return {
    bypassed: bypassReason !== null,
    bypassReason,
    channels,
    channelsOk,
    invitesRequired,
    invitesConfirmed: input.invites.confirmed,
    invitesPending: input.invites.pending,
    invitesOk,
    satisfied,
    joinRequestChannelAvailable: channels.some((channel) => !channel.ok && channel.url !== null),
  };
}

export interface GateProgress {
  channelsDone: number;
  channelsTotal: number;
  invitesDone: number;
  invitesRequired: number;
  stepsTotal: number;
  stepsDone: number;
  percent: number;
}

export function gateProgress(evaluation: GateEvaluation): GateProgress {
  const requiredChannels = evaluation.channels.filter((channel) => channel.required);
  const channelsDone = requiredChannels.filter((channel) => channel.ok).length;
  const channelsTotal = requiredChannels.length;
  const invitesRequired = evaluation.invitesRequired;
  const invitesDone = Math.min(evaluation.invitesConfirmed, invitesRequired || evaluation.invitesConfirmed);

  const stepsTotal = channelsTotal + invitesRequired;
  const stepsDone = channelsDone + Math.min(invitesDone, invitesRequired);
  const percent = stepsTotal === 0 ? 100 : Math.round((stepsDone / stepsTotal) * 100);

  return { channelsDone, channelsTotal, invitesDone, invitesRequired, stepsTotal, stepsDone, percent };
}

export function describeBlockers(evaluation: GateEvaluation): string[] {
  const blockers: string[] = [];
  for (const channel of evaluation.channels) {
    if (channel.required && !channel.ok) blockers.push(`Join ${channel.title}`);
  }
  if (evaluation.invitesRequired > evaluation.invitesConfirmed) {
    const missing = evaluation.invitesRequired - evaluation.invitesConfirmed;
    blockers.push(`Invite ${missing} more member${missing === 1 ? "" : "s"}`);
  }
  return blockers;
}
