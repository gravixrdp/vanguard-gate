import { describe, expect, it, vi } from "vitest";
import type { AppServices } from "../src/app.js";
import { deliverCard } from "../src/bot/delivery.js";
import { DEFAULT_SETTINGS } from "../src/domain/settings.js";

function makeServices(overrides: {
  ephemeral?: { ok: true; messageId: number; kind: "ephemeral" } | { ok: false; reason: string };
  direct?: { ok: true; messageId: number; kind: "regular" } | { ok: false; reason: string };
} = {}) {
  const gateway = {
    sendEphemeral: vi.fn(
      async (
        _target: { chatId: number; userId: number; messageThreadId: number | null },
        _text: string,
        _keyboard?: unknown,
      ) => overrides.ephemeral ?? { ok: true as const, messageId: 10, kind: "ephemeral" as const },
    ),
    send: vi.fn(
      async (_userId: number, _text: string, _options?: unknown) =>
        overrides.direct ?? { ok: true as const, messageId: 11, kind: "regular" as const },
    ),
    replyEphemeralToCallback: vi.fn(
      async (_callbackQueryId: string, _text: string, _keyboard?: unknown, _replace?: boolean) => ({
        ok: true as const,
        messageId: 12,
        kind: "ephemeral" as const,
      }),
    ),
  };
  return { services: { gateway } as unknown as AppServices, gateway };
}

const target = {
  chatId: -1001234,
  userId: 555,
  chatTitle: "Vanguard Founders",
  settings: DEFAULT_SETTINGS,
  isDirectChat: false,
};

describe("deliverCard", () => {
  it("prefers ephemeral delivery in groups", async () => {
    const { services, gateway } = makeServices();
    const outcome = await deliverCard(services, target, { text: "hello" });

    expect(outcome).toBe("ephemeral");
    expect(gateway.sendEphemeral).toHaveBeenCalledOnce();
    expect(gateway.send).not.toHaveBeenCalled();
  });

  it("falls back to a private message when ephemeral delivery fails", async () => {
    const { services, gateway } = makeServices({ ephemeral: { ok: false, reason: "not available" } });
    const outcome = await deliverCard(services, target, { text: "hello" });

    expect(outcome).toBe("direct");
    expect(gateway.send).toHaveBeenCalledOnce();
    expect(gateway.send.mock.calls[0]?.[0]).toBe(555);
  });

  it("reports failure when ephemeral and fallback are both unavailable", async () => {
    const { services } = makeServices({ ephemeral: { ok: false, reason: "not available" } });
    const outcome = await deliverCard(
      services,
      { ...target, settings: { ...DEFAULT_SETTINGS, directMessageFallback: false } },
      { text: "hello" },
    );
    expect(outcome).toBe("failed");
  });

  it("sends directly inside a private chat", async () => {
    const { services, gateway } = makeServices();
    const outcome = await deliverCard(services, { ...target, isDirectChat: true }, { text: "hello" });

    expect(outcome).toBe("direct");
    expect(gateway.sendEphemeral).not.toHaveBeenCalled();
  });

  it("replies in place when a callback query is provided", async () => {
    const { services, gateway } = makeServices();
    const outcome = await deliverCard(services, target, { text: "hello", callbackQueryId: "cbq-1" });

    expect(outcome).toBe("in_place");
    expect(gateway.replyEphemeralToCallback).toHaveBeenCalledWith("cbq-1", "hello", undefined, true);
  });

  it("does not leak a group card into the group when ephemeral is disabled", async () => {
    const { services, gateway } = makeServices();
    const outcome = await deliverCard(
      services,
      { ...target, settings: { ...DEFAULT_SETTINGS, ephemeralCards: false, directMessageFallback: false } },
      { text: "hello" },
    );

    expect(outcome).toBe("failed");
    expect(gateway.sendEphemeral).not.toHaveBeenCalled();
    expect(gateway.send).not.toHaveBeenCalled();
  });
});
