import type { Api } from "grammy";
import { createCache, type CacheStore } from "./cache/index.js";
import { config } from "./config.js";
import { RaidGuard } from "./core/anti-fraud.js";
import { AccessService } from "./services/access.js";
import { InviteService } from "./services/invites.js";
import { VerificationService } from "./services/verification.js";
import { TelegramGateway } from "./telegram/gateway.js";

export interface AppServices {
  cache: CacheStore;
  gateway: TelegramGateway;
  access: AccessService;
  invites: InviteService;
  verification: VerificationService;
  raid: RaidGuard;
  brand: string;
  consoleUrl: string | null;
}

export async function buildServices(api: Api): Promise<AppServices> {
  const cfg = config();
  const cache = await createCache(cfg.redisUrl, "app");
  const gateway = new TelegramGateway(api, cache);
  const access = new AccessService(gateway);
  const invites = new InviteService(gateway);
  const verification = new VerificationService(access, gateway, cache);
  const raid = new RaidGuard(cache, {
    threshold: 20,
    windowSeconds: 60,
  });
  const consoleUrl = cfg.publicUrl ? `${cfg.publicUrl.replace(/\/$/, "")}/console` : null;

  return {
    cache,
    gateway,
    access,
    invites,
    verification,
    raid,
    brand: "Vanguard",
    consoleUrl,
  };
}
