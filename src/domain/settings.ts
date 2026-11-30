import { z } from "zod";

export const gateModeSchema = z.enum(["none", "channels", "invites", "combined"]);
export type GateMode = z.infer<typeof gateModeSchema>;

export const chatSettingsSchema = z.object({
  gateMode: gateModeSchema.default("channels"),
  /** Invite gate: how many verified referrals are required. */
  inviteRequirement: z.number().int().min(0).max(100).default(0),
  /** Referral credit is granted only after the invitee stays this long. */
  inviteCreditDelayMinutes: z.number().int().min(0).max(10_080).default(0),
  /** Credit is revoked if the invitee leaves before this window ends. */
  referralRetentionHours: z.number().int().min(0).max(720).default(24),
  /** Mute new members until every gate is passed. */
  muteUntilVerified: z.boolean().default(true),
  /** Run the approval flow from chat_join_request instead of letting users in first. */
  useJoinRequests: z.boolean().default(false),
  /** Auto-decide join requests once gates are satisfied. */
  autoApproveJoinRequests: z.boolean().default(true),
  /** Deliver the gate card as an ephemeral message (visible only to its receiver). */
  ephemeralCards: z.boolean().default(true),
  /** Fall back to a direct message when an ephemeral card cannot be delivered. */
  directMessageFallback: z.boolean().default(true),
  /** Auto-approve members who pass the gates. */
  onboardingText: z.string().max(600).nullable().default(null),
  verifiedText: z.string().max(600).nullable().default(null),
  /** Ask for a confirmation tap before unlocking (human check). */
  challenge: z.enum(["none", "confirm"]).default("confirm"),
  /** Re-check channel membership on this cadence. 0 disables the sweeper. */
  recheckMinutes: z.number().int().min(0).max(1440).default(60),
  /** Bypass rules. */
  bypassAdmins: z.boolean().default(true),
  bypassWhitelist: z.boolean().default(true),
  bypassLinkedChannel: z.boolean().default(false),
  /** Anti-abuse. */
  antiRaid: z.boolean().default(true),
  raidJoinsPerWindow: z.number().int().min(3).max(500).default(20),
  raidWindowSeconds: z.number().int().min(10).max(3600).default(60),
  /** Minimum telegram user id (approximate account age gate for freshly created accounts). */
  minUserId: z.number().int().min(0).default(0),
  /** Count only invitees that are still present. */
  strictInviteAudit: z.boolean().default(true),
  /** Branding. */
  brandTitle: z.string().max(40).nullable().default(null),
  locale: z.enum(["en"]).default("en"),
});

export type ChatSettings = z.infer<typeof chatSettingsSchema>;

export const DEFAULT_SETTINGS: ChatSettings = chatSettingsSchema.parse({});

export function parseSettings(raw: unknown): ChatSettings {
  const result = chatSettingsSchema.safeParse(raw ?? {});
  return result.success ? result.data : DEFAULT_SETTINGS;
}

export function mergeSettings(current: ChatSettings, patch: Partial<ChatSettings>): ChatSettings {
  return chatSettingsSchema.parse({ ...current, ...patch });
}

export function gateSummary(mode: GateMode, inviteRequirement: number): string {
  switch (mode) {
    case "channels":
      return "Channel subscription required";
    case "invites":
      return `${inviteRequirement} invite${inviteRequirement === 1 ? "" : "s"} required`;
    case "combined":
      return `Channel subscription and ${inviteRequirement} invite${inviteRequirement === 1 ? "" : "s"}`;
    default:
      return "Open access";
  }
}
