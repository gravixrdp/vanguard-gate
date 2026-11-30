import { describe, expect, it } from "vitest";
import { describeBlockers, evaluateGate, gateProgress } from "../src/core/gate-engine.js";
import { DEFAULT_SETTINGS } from "../src/domain/settings.js";

const base = DEFAULT_SETTINGS;

function channel(ref: string, isMember: boolean, url: string | null = `https://t.me/${ref.slice(1)}`) {
  return { ref, title: ref, url, isMember, required: true };
}

describe("evaluateGate", () => {
  it("blocks a member who misses one required channel", () => {
    const result = evaluateGate({
      settings: { ...base, gateMode: "channels" },
      channels: [channel("@alpha", true), channel("@beta", false)],
      invites: { confirmed: 0, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });

    expect(result.channelsOk).toBe(false);
    expect(result.satisfied).toBe(false);
    expect(result.channels.map((entry) => entry.ok)).toEqual([true, false]);
  });

  it("unlocks when every channel is joined", () => {
    const result = evaluateGate({
      settings: { ...base, gateMode: "channels" },
      channels: [channel("@alpha", true), channel("@beta", true)],
      invites: { confirmed: 0, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });

    expect(result.satisfied).toBe(true);
    expect(result.bypassed).toBe(false);
  });

  it("requires both channels and invites in combined mode", () => {
    const settings = { ...base, gateMode: "combined" as const, inviteRequirement: 3 };
    const channelsOk = evaluateGate({
      settings,
      channels: [channel("@alpha", true)],
      invites: { confirmed: 3, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });
    expect(channelsOk.satisfied).toBe(true);

    const invitesMissing = evaluateGate({
      settings,
      channels: [channel("@alpha", true)],
      invites: { confirmed: 2, pending: 1 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });
    expect(invitesMissing.satisfied).toBe(false);
    expect(invitesMissing.invitesPending).toBe(1);
  });

  it("ignores invites in channels-only mode", () => {
    const result = evaluateGate({
      settings: { ...base, gateMode: "channels", inviteRequirement: 5 },
      channels: [channel("@alpha", true)],
      invites: { confirmed: 0, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });
    expect(result.invitesRequired).toBe(0);
    expect(result.satisfied).toBe(true);
  });

  it("honours administrator bypass before other rules", () => {
    const result = evaluateGate({
      settings: { ...base, gateMode: "combined", inviteRequirement: 4, bypassAdmins: true },
      channels: [channel("@alpha", false)],
      invites: { confirmed: 0, pending: 0 },
      bypass: { admin: true, whitelist: true, linkedChannel: true },
    });
    expect(result.satisfied).toBe(true);
    expect(result.bypassReason).toBe("admin");
  });

  it("treats open access as satisfied without a bypass flag", () => {
    const result = evaluateGate({
      settings: { ...base, gateMode: "none", inviteRequirement: 0 },
      channels: [],
      invites: { confirmed: 0, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });
    expect(result.satisfied).toBe(true);
    expect(result.bypassReason).toBe("open");
  });
});

describe("gateProgress", () => {
  it("reports a combined percentage across channels and invites", () => {
    const evaluation = evaluateGate({
      settings: { ...base, gateMode: "combined", inviteRequirement: 2 },
      channels: [channel("@alpha", true), channel("@beta", false)],
      invites: { confirmed: 1, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });
    const progress = gateProgress(evaluation);
    expect(progress.channelsDone).toBe(1);
    expect(progress.channelsTotal).toBe(2);
    expect(progress.stepsTotal).toBe(4);
    expect(progress.stepsDone).toBe(2);
    expect(progress.percent).toBe(50);
  });

  it("never exceeds one hundred percent when invites overshoot the target", () => {
    const evaluation = evaluateGate({
      settings: { ...base, gateMode: "invites", inviteRequirement: 2 },
      channels: [],
      invites: { confirmed: 10, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });
    expect(gateProgress(evaluation).percent).toBe(100);
  });
});

describe("describeBlockers", () => {
  it("lists each unmet requirement in plain language", () => {
    const evaluation = evaluateGate({
      settings: { ...base, gateMode: "combined", inviteRequirement: 3 },
      channels: [channel("@alpha", false)],
      invites: { confirmed: 1, pending: 0 },
      bypass: { admin: false, whitelist: false, linkedChannel: false },
    });
    expect(describeBlockers(evaluation)).toEqual(["Join @alpha", "Invite 2 more members"]);
  });
});
