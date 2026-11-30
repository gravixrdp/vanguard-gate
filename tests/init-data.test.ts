import { describe, expect, it } from "vitest";
import { signInitData, validateInitData } from "../src/server/init-data.js";

const token = "999000111:unit-test-signing-key-not-a-real-bot";
const now = 1_780_000_000_000; // fixed clock
const authDate = Math.floor(now / 1000);

function makeInitData(overrides: Record<string, string> = {}): string {
  return signInitData(
    {
      auth_date: String(authDate),
      query_id: "AAH-test-query",
      user: JSON.stringify({ id: 42, first_name: "Ada", username: "ada" }),
      ...overrides,
    },
    token,
  );
}

describe("Mini App initData validation", () => {
  it("accepts a correctly signed payload", () => {
    const result = validateInitData(makeInitData(), token, { now });
    expect(result.user.id).toBe(42);
    expect(result.user.first_name).toBe("Ada");
    expect(result.authDate).toBe(authDate);
    expect(result.queryId).toBe("AAH-test-query");
  });

  it("rejects a payload signed with a different bot token", () => {
    const initData = signInitData(
      { auth_date: String(authDate), user: JSON.stringify({ id: 1, first_name: "X" }) },
      "111222333:different-token",
    );
    expect(() => validateInitData(initData, token, { now })).toThrow(/signature/);
  });

  it("rejects tampered user data", () => {
    const valid = makeInitData();
    const tampered = valid.replace(/%22id%22%3A42/, "%22id%22%3A43");
    expect(tampered).not.toBe(valid);
    expect(() => validateInitData(tampered, token, { now })).toThrow(/signature/);
  });

  it("rejects stale initData", () => {
    const stale = makeInitData({ auth_date: String(authDate - 90_000) });
    expect(() => validateInitData(stale, token, { now, maxAgeSeconds: 3_600 })).toThrow(/expired/);
  });

  it("rejects a missing hash", () => {
    expect(() => validateInitData("auth_date=1&user=%7B%7D", token, { now })).toThrow(/hash/);
  });

  it("rejects an empty string", () => {
    expect(() => validateInitData("", token, { now })).toThrow(/empty/);
  });
});
