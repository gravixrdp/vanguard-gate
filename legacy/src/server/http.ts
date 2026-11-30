import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type { Bot } from "grammy";
import type { AppContext } from "../bot/context.js";
import type { AppServices } from "../app.js";
import { config } from "../config.js";
import {
  analytics,
  audit,
  chats,
  gateChannels,
  members,
  referrals,
} from "../db/repositories.js";
import { chatTitleFor } from "../domain/chat.js";
import { mergeSettings, parseSettings, chatSettingsSchema } from "../domain/settings.js";
import { logger } from "../logger.js";
import { isChatAdmin } from "../bot/guards.js";
import { validateInitData } from "./init-data.js";

const here = dirname(fileURLToPath(import.meta.url));
const webappRoot = resolve(here, "..", "..", "webapp");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://telegram.org",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "connect-src 'self'",
  "frame-ancestors https://web.telegram.org https://*.telegram.org",
].join("; ");

export interface ServerDeps {
  bot: Bot<AppContext>;
  services: AppServices;
}

function getInitData(request: FastifyRequest): string | null {
  const header = request.headers["x-telegram-init-data"];
  if (typeof header === "string" && header.length > 0) return header;
  const authorization = request.headers.authorization;
  if (typeof authorization === "string" && authorization.startsWith("tma ")) {
    return authorization.slice(4);
  }
  return null;
}

export function createServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 1_048_576 });

  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("Content-Security-Policy", CSP);
    return payload;
  });

  app.get("/healthz", async () => ({
    ok: true,
    service: "vanguard-gate",
    cache: deps.services.cache.kind,
    uptimeSeconds: Math.round(process.uptime()),
  }));

  app.post(config().webhookPath, async (request, reply) => {
    const cfg = config();
    if (cfg.webhookSecret) {
      const token = request.headers["x-telegram-bot-api-secret-token"];
      if (token !== cfg.webhookSecret) {
        reply.code(401);
        return { ok: false };
      }
    }
    try {
      await deps.bot.handleUpdate(request.body as never);
    } catch (error) {
      logger().error({ err: error }, "webhook update failed");
    }
    return { ok: true };
  });

  // ------------------------------------------------------------- mini app
  app.get("/console", async (_request, reply) => reply.redirect("/console/", 302));

  app.get("/console/*", async (request, reply) => {
    const wildcard = (request.params as Record<string, string>)["*"] ?? "";
    const requested = wildcard === "" || wildcard.endsWith("/") ? `${wildcard}index.html` : wildcard;
    const normalized = normalize(requested).replace(/^([/\\])+/, "");
    const absolute = resolve(join(webappRoot, normalized));
    if (!absolute.startsWith(webappRoot + sep) && absolute !== webappRoot) {
      reply.code(403);
      return { ok: false, error: "forbidden" };
    }
    try {
      const info = await stat(absolute);
      if (!info.isFile()) throw new Error("not a file");
      reply.header("Content-Type", MIME[extname(absolute).toLowerCase()] ?? "application/octet-stream");
      reply.header("Cache-Control", normalized === "index.html" ? "no-store" : "public, max-age=300");
      return reply.send(createReadStream(absolute));
    } catch {
      reply.code(404);
      return { ok: false, error: "not_found" };
    }
  });

  // ---------------------------------------------------------- console api
  app.get("/api/console/bootstrap", async (request, reply) => {
    const chatId = Number((request.query as Record<string, string>).chat_id);
    if (!Number.isFinite(chatId)) {
      reply.code(400);
      return { ok: false, error: "chat_id is required" };
    }

    const initData = getInitData(request);
    if (!initData) {
      reply.code(401);
      return { ok: false, error: "init_data_required" };
    }

    let userId: number;
    try {
      const validated = validateInitData(initData, config().botToken, { maxAgeSeconds: 86_400 });
      userId = validated.user.id;
    } catch (error) {
      logger().info({ err: error }, "mini app auth failed");
      reply.code(401);
      return { ok: false, error: "init_data_invalid" };
    }

    if (!(await isChatAdmin(deps.services, chatId, userId))) {
      reply.code(403);
      return { ok: false, error: "forbidden" };
    }

    const record = await chats.get(chatId);
    if (!record) {
      reply.code(404);
      return { ok: false, error: "chat_not_found" };
    }

    const settings = parseSettings(record.settings);
    const [stats, series, totals, leaderboard, channels] = await Promise.all([
      members.stats(chatId),
      analytics.series(chatId, 14),
      analytics.totals(chatId, 30),
      referrals.leaderboard(chatId, 10),
      gateChannels.list(chatId, false),
    ]);

    const conversion = stats.total > 0 ? stats.verified / stats.total : 0;

    return {
      ok: true,
      chat: { id: record.id, title: chatTitleFor(record), username: record.username },
      settings,
      stats: {
        total: stats.total,
        pending: stats.pending,
        verified: stats.verified,
        banned: stats.banned,
        conversion,
      },
      totals,
      series,
      leaderboard: leaderboard.map((entry, index) => ({ rank: index + 1, invites: entry.total })),
      channels: channels.map((channel) => ({
        ref: channel.channel_ref,
        title: channel.title ?? channel.channel_ref,
        active: channel.is_active,
      })),
      consoleUrl: deps.services.consoleUrl,
    };
  });

  app.post("/api/console/settings", async (request, reply) => {
    const body = request.body as { chat_id?: number; patch?: Record<string, unknown> } | null;
    const chatId = Number(body?.chat_id);
    if (!Number.isFinite(chatId) || !body?.patch) {
      reply.code(400);
      return { ok: false, error: "invalid_payload" };
    }

    const initData = getInitData(request);
    if (!initData) {
      reply.code(401);
      return { ok: false, error: "init_data_required" };
    }

    let userId: number;
    try {
      userId = validateInitData(initData, config().botToken).user.id;
    } catch {
      reply.code(401);
      return { ok: false, error: "init_data_invalid" };
    }

    if (!(await isChatAdmin(deps.services, chatId, userId))) {
      reply.code(403);
      return { ok: false, error: "forbidden" };
    }

    const record = await chats.get(chatId);
    if (!record) {
      reply.code(404);
      return { ok: false, error: "chat_not_found" };
    }

    const patchSchema = chatSettingsSchema.partial();
    const parsed = patchSchema.safeParse(body.patch);
    if (!parsed.success) {
      reply.code(422);
      return { ok: false, error: "invalid_settings", details: parsed.error.issues };
    }

    const next = mergeSettings(parseSettings(record.settings), parsed.data);
    await chats.updateSettings(chatId, next);
    await audit.log({ chatId, actorId: userId, action: "settings.console", meta: parsed.data });

    return { ok: true, settings: next };
  });

  app.post("/api/console/gates/remove", async (request, reply) => {
    const body = request.body as { chat_id?: number; ref?: string } | null;
    const chatId = Number(body?.chat_id);
    const ref = body?.ref;
    if (!Number.isFinite(chatId) || !ref) {
      reply.code(400);
      return { ok: false, error: "invalid_payload" };
    }

    const initData = getInitData(request);
    if (!initData) {
      reply.code(401);
      return { ok: false, error: "init_data_required" };
    }

    let userId: number;
    try {
      userId = validateInitData(initData, config().botToken).user.id;
    } catch {
      reply.code(401);
      return { ok: false, error: "init_data_invalid" };
    }

    if (!(await isChatAdmin(deps.services, chatId, userId))) {
      reply.code(403);
      return { ok: false, error: "forbidden" };
    }

    const removed = await gateChannels.remove(chatId, ref);
    await audit.log({ chatId, actorId: userId, action: "channel.removed.console", target: ref });
    return { ok: true, removed };
  });

  app.get("/api/console/groups", async (request, reply) => {
    const initData = getInitData(request);
    if (!initData) {
      reply.code(401);
      return { ok: false, error: "init_data_required" };
    }

    let userId: number;
    try {
      userId = validateInitData(initData, config().botToken).user.id;
    } catch {
      reply.code(401);
      return { ok: false, error: "init_data_invalid" };
    }

    const active = await chats.listActive();
    const groups = [];
    for (const record of active.slice(0, 40)) {
      if (await isChatAdmin(deps.services, record.id, userId)) {
        groups.push({ id: record.id, title: chatTitleFor(record), username: record.username });
      }
    }
    return { ok: true, groups };
  });

  app.post("/api/console/sync", async (request, reply) => {
    const body = request.body as { chat_id?: number } | null;
    const chatId = Number(body?.chat_id);
    if (!Number.isFinite(chatId)) {
      reply.code(400);
      return { ok: false, error: "chat_id is required" };
    }

    const initData = getInitData(request);
    if (!initData) {
      reply.code(401);
      return { ok: false, error: "init_data_required" };
    }

    let userId: number;
    try {
      userId = validateInitData(initData, config().botToken).user.id;
    } catch {
      reply.code(401);
      return { ok: false, error: "init_data_invalid" };
    }

    if (!(await isChatAdmin(deps.services, chatId, userId))) {
      reply.code(403);
      return { ok: false, error: "forbidden" };
    }

    const record = await chats.get(chatId);
    if (!record) {
      reply.code(404);
      return { ok: false, error: "chat_not_found" };
    }

    const result = await deps.services.verification.sweepPending(chatId, parseSettings(record.settings), 50);
    await audit.log({ chatId, actorId: userId, action: "members.sync.console", meta: result });
    return { ok: true, ...result };
  });

  return app;
}
