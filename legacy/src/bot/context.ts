import type { Context } from "grammy";
import type { User } from "grammy/types";

/**
 * Every update we handle originates from a user. A guard middleware drops the
 * rest, so handlers can rely on `ctx.from` being present.
 */
export type AppContext = Context & { from: User };
