import { buildServices } from "./app.js";
import { ALLOWED_UPDATES, attachHandlers, configureBotProfile, createBot } from "./bot/index.js";
import { config } from "./config.js";
import { closeDb } from "./db/pool.js";
import { migrate } from "./db/migrate.js";
import { startSweeper } from "./jobs/sweeper.js";
import { logger } from "./logger.js";
import { createServer } from "./server/http.js";

async function main(): Promise<void> {
  const cfg = config();
  const log = logger();
  log.info({ mode: cfg.BOT_MODE, env: cfg.NODE_ENV }, "vanguard gate starting");

  await migrate();

  const bot = createBot();
  await bot.init();

  const services = await buildServices(bot.api);
  attachHandlers(bot, services);
  await configureBotProfile(bot, services);

  const server = createServer({ bot, services });
  await server.listen({ port: cfg.PORT, host: "0.0.0.0" });
  log.info({ port: cfg.PORT }, "http server listening");

  const sweeper = startSweeper(services);

  if (cfg.BOT_MODE === "webhook") {
    const url = `${cfg.publicUrl!.replace(/\/$/, "")}${cfg.webhookPath}`;
    await bot.api.setWebhook(url, {
      secret_token: cfg.webhookSecret,
      allowed_updates: [...ALLOWED_UPDATES],
      drop_pending_updates: false,
    });
    log.info({ url }, "webhook registered");
  } else {
    await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => undefined);
    void bot.start({
      allowed_updates: [...ALLOWED_UPDATES],
      onStart: (info) => log.info({ username: info.username }, "long polling active"),
    });
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, "shutting down");
    clearInterval(sweeper);
    try {
      await bot.stop();
    } catch (error) {
      log.warn({ err: error }, "bot stop failed");
    }
    await server.close().catch(() => undefined);
    await services.cache.close().catch(() => undefined);
    await closeDb().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => log.error({ err: reason }, "unhandled rejection"));
}

main().catch((error) => {
  logger().fatal({ err: error }, "fatal startup error");
  process.exit(1);
});
