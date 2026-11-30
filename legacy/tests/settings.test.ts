import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, chatSettingsSchema, gateSummary, mergeSettings, parseSettings } from "../src/domain/settings.js";

describe("chat settings", () => {
  it("ships safe production defaults", () => {
    expect(DEFAULT_SETTINGS.gateMode).toBe("channels");
    expect(DEFAULT_SETTINGS.ephemeralCards).toBe(true);
    expect(DEFAULT_SETTINGS.directMessageFallback).toBe(true);
    expect(DEFAULT_SETTINGS.muteUntilVerified).toBe(true);
    expect(DEFAULT_SETTINGS.antiRaid).toBe(true);
    expect(DEFAULT_SETTINGS.bypassAdmins).toBe(true);
  });

  it("falls back to defaults for empty or corrupted rows", () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ gateMode: "nonsense" })).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps unrelated fields when a single value changes", () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { inviteRequirement: 4 });
    expect(next.inviteRequirement).toBe(4);
    expect(next.muteUntilVerified).toBe(true);
    expect(next.antiRaid).toBe(true);
  });

  it("rejects out-of-range values", () => {
    const result = chatSettingsSchema.safeParse({ inviteRequirement: 500 });
    expect(result.success).toBe(false);
  });

  it("describes the active gate in one line", () => {
    expect(gateSummary("channels", 0)).toBe("Channel subscription required");
    expect(gateSummary("invites", 1)).toBe("1 invite required");
    expect(gateSummary("combined", 3)).toBe("Channel subscription and 3 invites");
    expect(gateSummary("none", 0)).toBe("Open access");
  });
});
