export type ChatKind = "group" | "supergroup" | "channel";

export interface ChatRecord {
  id: number;
  kind: ChatKind;
  title: string | null;
  username: string | null;
  owner_id: number | null;
  settings: Record<string, unknown>;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface GateChannelRecord {
  id: number;
  chat_id: number;
  channel_ref: string;
  channel_id: number | null;
  title: string | null;
  invite_url: string | null;
  requires_join_request: boolean;
  position: number;
  is_active: boolean;
  created_at: Date;
}

export type MemberStatus = "pending" | "verified" | "banned" | "left";
export type MemberSource = "unknown" | "join_request" | "invite" | "direct_add" | "command";

export interface MemberRecord {
  chat_id: number;
  user_id: number;
  status: MemberStatus;
  source: MemberSource;
  inviter_id: number | null;
  invite_ref: string | null;
  joined_at: Date;
  verified_at: Date | null;
  unlocked_at: Date | null;
  attempts: number;
  last_check_at: Date | null;
  notes: Record<string, unknown>;
}

export interface InviteLinkRecord {
  chat_id: number;
  user_id: number;
  ref: string;
  url: string;
  is_active: boolean;
  created_at: Date;
}

export interface ReferralRecord {
  id: number;
  chat_id: number;
  inviter_id: number;
  invitee_id: number;
  ref: string | null;
  status: "active" | "left" | "reverted";
  created_at: Date;
  left_at: Date | null;
}

export interface ChannelCheck {
  ref: string;
  title: string;
  url: string | null;
  ok: boolean;
  required: boolean;
}

export interface GateEvaluation {
  bypassed: boolean;
  bypassReason: "admin" | "whitelist" | "linked_channel" | "open" | null;
  channels: ChannelCheck[];
  channelsOk: boolean;
  invitesRequired: number;
  invitesConfirmed: number;
  invitesPending: number;
  invitesOk: boolean;
  satisfied: boolean;
  joinRequestChannelAvailable: boolean;
}

export type EventKind =
  | "join"
  | "join_request"
  | "gate_shown"
  | "verify_attempt"
  | "verified"
  | "unlock"
  | "invite_confirmed"
  | "invite_reverted"
  | "leave"
  | "declined"
  | "raid_detected"
  | "config_changed";
