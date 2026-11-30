import type { CacheStore } from "../cache/index.js";
import { analytics, events, members } from "../db/repositories.js";
import type { MemberRecord } from "../domain/types.js";
import type { ChatSettings } from "../domain/settings.js";
import type { GateEvaluation } from "../domain/types.js";
import type { TelegramGateway } from "../telegram/gateway.js";
import { consumeRateLimit } from "../core/anti-fraud.js";
import { gateProgress, type GateProgress } from "../core/gate-engine.js";
import type { AccessService } from "./access.js";
import { logger } from "../logger.js";

export interface VerifyInput {
  chatId: number;
  userId: number;
  settings: ChatSettings;
  trigger: "button" | "auto" | "sweeper" | "join_request";
  linkedChannelId?: number | null;
  cooldownSeconds?: number;
}

export interface VerifyOutcome {
  throttled: boolean;
  unlocked: boolean;
  alreadyVerified: boolean;
  evaluation: GateEvaluation;
  progress: GateProgress;
  member: MemberRecord | null;
  suspicious: boolean;
}

export class VerificationService {
  constructor(
    private readonly access: AccessService,
    private readonly gateway: TelegramGateway,
    private readonly cache: CacheStore,
  ) {}

  async evaluateOnly(input: VerifyInput): Promise<{ evaluation: GateEvaluation; progress: GateProgress }> {
    const snapshot = await this.access.snapshot({
      chatId: input.chatId,
      userId: input.userId,
      settings: input.settings,
      linkedChannelId: input.linkedChannelId ?? null,
    });
    return { evaluation: snapshot.evaluation, progress: gateProgress(snapshot.evaluation) };
  }

  async verify(input: VerifyInput): Promise<VerifyOutcome> {
    const cooldown = input.cooldownSeconds ?? 5;
    if (cooldown > 0) {
      const decision = await consumeRateLimit(
        this.cache,
        `verify:${input.chatId}:${input.userId}`,
        1,
        cooldown,
      );
      if (!decision.allowed) {
        const snapshot = await this.access.snapshot({
          chatId: input.chatId,
          userId: input.userId,
          settings: input.settings,
          linkedChannelId: input.linkedChannelId ?? null,
        });
        return {
          throttled: true,
          unlocked: false,
          alreadyVerified: false,
          evaluation: snapshot.evaluation,
          progress: gateProgress(snapshot.evaluation),
          member: null,
          suspicious: false,
        };
      }
    }

    const existing = await members.ensureJoin({ chatId: input.chatId, userId: input.userId, source: "command" });
    const wasVerified = existing.status === "verified";
    await members.bumpAttempt(input.chatId, input.userId);

    const snapshot = await this.access.snapshot({
      chatId: input.chatId,
      userId: input.userId,
      settings: input.settings,
      linkedChannelId: input.linkedChannelId ?? null,
    });

    if (!snapshot.evaluation.satisfied) {
      return {
        throttled: false,
        unlocked: false,
        alreadyVerified: false,
        evaluation: snapshot.evaluation,
        progress: gateProgress(snapshot.evaluation),
        member: existing,
        suspicious: false,
      };
    }

    if (!wasVerified) {
      await members.markVerified(input.chatId, input.userId);
      if (input.settings.muteUntilVerified) {
        await this.gateway.unrestrict(input.chatId, input.userId);
      }
      await analytics.bump(input.chatId, "verified");
      await events.emit({
        chatId: input.chatId,
        userId: input.userId,
        kind: "verified",
        payload: { trigger: input.trigger, bypass: snapshot.evaluation.bypassReason },
      });
      logger().info(
        { chatId: input.chatId, userId: input.userId, trigger: input.trigger },
        "member verified",
      );
    }

    return {
      throttled: false,
      unlocked: true,
      alreadyVerified: wasVerified,
      evaluation: snapshot.evaluation,
      progress: gateProgress(snapshot.evaluation),
      member: existing,
      suspicious: false,
    };
  }

  /** Periodic safety net: re-locks members that left a required channel. */
  async sweepPending(chatId: number, settings: ChatSettings, limit = 50): Promise<{ checked: number; unlocked: number }> {
    const pending = await members.listPending(chatId, limit);
    let unlocked = 0;
    for (const member of pending) {
      try {
        const result = await this.verify({
          chatId,
          userId: member.user_id,
          settings,
          trigger: "sweeper",
          cooldownSeconds: 0,
        });
        if (result.unlocked) unlocked += 1;
      } catch (error) {
        logger().warn({ err: error, chatId, userId: member.user_id }, "sweeper check failed");
      }
    }
    return { checked: pending.length, unlocked };
  }
}
