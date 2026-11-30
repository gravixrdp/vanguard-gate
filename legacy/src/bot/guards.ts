import type { Context } from "grammy";
import { config } from "../config.js";
import type { AppServices } from "../app.js";

export function isSuperadmin(userId: number | undefined): boolean {
  if (!userId) return false;
  return config().superadminIds.includes(String(userId));
}

export async function isChatAdmin(
  services: AppServices,
  chatId: number,
  userId: number | undefined,
): Promise<boolean> {
  if (!userId) return false;
  if (isSuperadmin(userId)) return true;
  try {
    const membership = await services.gateway.getChatMember(chatId, userId);
    return membership.status === "creator" || membership.status === "administrator";
  } catch {
    return false;
  }
}

export interface AdminGate {
  chatId: number;
  userId: number;
  allowed: boolean;
}

export async function resolveAdminGate(
  ctx: Context,
  services: AppServices,
  chatId: number,
): Promise<AdminGate> {
  const userId = ctx.from?.id;
  const allowed = await isChatAdmin(services, chatId, userId);
  return { chatId, userId: userId ?? 0, allowed };
}

export function commandArgs(ctx: Context): string[] {
  return (ctx.match ?? "").toString().trim().split(/\s+/).filter(Boolean);
}

export function parseLeadingInt(value: string | undefined, min: number, max: number): number | null {
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}
