import type { AppServices } from "../app.js";
import { chats } from "../db/repositories.js";
import { parseSettings } from "../domain/settings.js";
import { logger } from "../logger.js";

/**
 * Safety net for members whose gates were satisfied later (they joined a
 * required channel afterwards) or who lost a required channel subscription.
 */
export function startSweeper(services: AppServices): NodeJS.Timeout {
  const timer = setInterval(() => {
    void runSweep(services).catch((error) => logger().error({ err: error }, "sweeper tick failed"));
  }, 60_000);
  timer.unref();
  logger().info("membership sweeper scheduled");
  return timer;
}

export async function runSweep(services: AppServices): Promise<void> {
  const active = await chats.listActive();
  for (const record of active) {
    const settings = parseSettings(record.settings);
    if (settings.recheckMinutes === 0) continue;

    const lockSeconds = Math.max(60, settings.recheckMinutes * 60 - 5);
    if (!(await services.cache.acquireLock(`sweep:${record.id}`, lockSeconds))) continue;

    const result = await services.verification.sweepPending(record.id, settings, 50);
    if (result.checked > 0) {
      logger().info({ chatId: record.id, ...result }, "sweeper pass finished");
    }
  }
}
