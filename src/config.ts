import { z } from "zod";

const env = process.env;

function csvList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  botToken: z.string().min(20, "bot token is missing"),
  BOT_MODE: z.enum(["webhook", "polling"]).default("polling"),
  botUsername: z.string().optional(),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  publicUrl: z.string().url().optional(),
  webhookSecret: z.string().min(8).optional(),

  databaseUrl: z.string().min(1, "database url is missing"),
  redisUrl: z.string().optional(),

  superadminIds: z.array(z.string().regex(/^\d+$/)).default([]),
  DEFAULT_TIMEZONE: z.string().default("UTC"),
  GATE_RECHECK_SECONDS: z.coerce.number().int().min(5).max(3600).default(45),
  VERIFY_COOLDOWN_SECONDS: z.coerce.number().int().min(1).max(600).default(5),
  MEMBER_CACHE_SECONDS: z.coerce.number().int().min(0).max(600).default(60),
});

export type AppConfig = z.infer<typeof schema> & {
  isProduction: boolean;
  webhookPath: string;
};

function build(): AppConfig {
  const parsed = schema.safeParse({
    NODE_ENV: env.NODE_ENV,
    LOG_LEVEL: env.LOG_LEVEL,
    botToken: env.BOT_TOKEN,
    BOT_MODE: env.BOT_MODE,
    botUsername: env.BOT_USERNAME,
    PORT: env.PORT,
    publicUrl: env.PUBLIC_URL,
    webhookSecret: env.WEBHOOK_SECRET,
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    superadminIds: csvList(env.SUPERADMIN_IDS),
    DEFAULT_TIMEZONE: env.DEFAULT_TIMEZONE,
    GATE_RECHECK_SECONDS: env.GATE_RECHECK_SECONDS,
    VERIFY_COOLDOWN_SECONDS: env.VERIFY_COOLDOWN_SECONDS,
    MEMBER_CACHE_SECONDS: env.MEMBER_CACHE_SECONDS,
  });

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid configuration -> ${details}`);
  }
  const value = parsed.data;
  if (value.BOT_MODE === "webhook" && !value.publicUrl) {
    throw new Error("Invalid configuration -> PUBLIC_URL is required when BOT_MODE=webhook");
  }
  if (value.BOT_MODE === "webhook" && !value.webhookSecret) {
    throw new Error("Invalid configuration -> WEBHOOK_SECRET is required when BOT_MODE=webhook");
  }
  return {
    ...value,
    isProduction: value.NODE_ENV === "production",
    webhookPath: "/telegram/webhook",
  };
}

let cached: AppConfig | undefined;

export function config(): AppConfig {
  cached ??= build();
  return cached;
}

export function resetConfigCache(): void {
  cached = undefined;
}
