export interface ChatLike {
  id: number;
  title?: string | null;
  username?: string | null;
}

export function chatTitleFor(chat: ChatLike): string {
  return chat.title?.trim() || (chat.username ? `@${chat.username}` : "this community");
}

export function groupUrl(chat: ChatLike): string | null {
  return chat.username ? `https://t.me/${chat.username}` : null;
}

export function parseChannelReference(input: string): { ref: string; username: string | null; channelId: number | null } | null {
  const raw = input.trim();
  if (!raw) return null;

  if (/^-?\d{6,}$/.test(raw)) return { ref: raw, username: null, channelId: Number(raw) };

  const inviteLink = raw.match(/t\.me\/\+([A-Za-z0-9_-]+)/);
  if (inviteLink?.[1]) return { ref: `+${inviteLink[1]}`, username: null, channelId: null };

  const urlMatch = raw.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{4,32})\/?$/);
  const username = urlMatch?.[1] ?? (/^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(raw) ? raw.replace(/^@/, "") : null);
  if (!username) return null;

  return { ref: `@${username}`, username, channelId: null };
}

export function isGroupChatType(type: string): boolean {
  return type === "group" || type === "supergroup";
}
