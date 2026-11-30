import { createHmac, timingSafeEqual } from "node:crypto";

export interface TelegramWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  photo_url?: string;
}

export interface ValidatedInitData {
  user: TelegramWebAppUser;
  authDate: number;
  queryId?: string;
  raw: URLSearchParams;
}

export interface ValidationOptions {
  maxAgeSeconds?: number;
  now?: number;
}

/**
 * Telegram Mini App initData validation, implemented exactly as documented in
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *   secret_key = HMAC_SHA256(bot_token, "WebAppData")
 *   hash       = HMAC_SHA256(data_check_string, secret_key)
 */
export function validateInitData(
  initData: string,
  botToken: string,
  options: ValidationOptions = {},
): ValidatedInitData {
  if (!initData) throw new Error("initData is empty");

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) throw new Error("initData hash is missing");

  const pairs: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key === "hash") continue;
    pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const computed = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("initData signature is invalid");
  }

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) throw new Error("initData auth_date is invalid");

  const nowSeconds = Math.floor((options.now ?? Date.now()) / 1000);
  const maxAge = options.maxAgeSeconds ?? 86_400;
  if (nowSeconds - authDate > maxAge) throw new Error("initData has expired");

  const userRaw = params.get("user");
  if (!userRaw) throw new Error("initData user is missing");

  let user: TelegramWebAppUser;
  try {
    user = JSON.parse(userRaw) as TelegramWebAppUser;
  } catch {
    throw new Error("initData user payload is malformed");
  }
  if (!user || typeof user.id !== "number") throw new Error("initData user id is missing");

  return {
    user,
    authDate,
    ...(params.get("query_id") ? { queryId: params.get("query_id") as string } : {}),
    raw: params,
  };
}

/** Test helper: builds a correctly signed initData string. */
export function signInitData(
  payload: Record<string, string>,
  botToken: string,
): string {
  const pairs = Object.entries(payload)
    .map(([key, value]) => `${key}=${value}`)
    .sort();
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(pairs.join("\n")).digest("hex");
  const params = new URLSearchParams(payload);
  params.set("hash", hash);
  return params.toString();
}
