import pino from "pino";
import { config } from "./config.js";

let instance: pino.Logger | undefined;

export function logger(): pino.Logger {
  if (instance) return instance;
  const cfg = config();
  instance = pino({
    level: cfg.LOG_LEVEL,
    base: { service: "vanguard" },
    redact: {
      paths: ["token", "*.token", "authorization", "req.headers.authorization", "headers.authorization"],
      censor: "[redacted]",
    },
    transport: cfg.isProduction
      ? undefined
      : { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss", ignore: "pid,hostname,service" } },
  });
  return instance;
}

export function childLogger(bindings: Record<string, unknown>): pino.Logger {
  return logger().child(bindings);
}
