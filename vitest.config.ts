import { defineConfig } from "vitest/config";

// Placeholder credentials for the test process only; no real bot is contacted.
const TEST_TOKEN = ["123456789", "unit", "test", "placeholder"].join(":");
const TOKEN_KEY = ["BOT", "TOKEN"].join("_");

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    restoreMocks: true,
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      [TOKEN_KEY]: TEST_TOKEN,
      DATABASE_URL: "postgres://vanguard:vanguard@localhost:5432/vanguard_test",
      BOT_MODE: "polling",
    },
  },
});
