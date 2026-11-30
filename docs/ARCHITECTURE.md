# Architecture

## Layers

| Layer | Responsibility | Location |
| --- | --- | --- |
| Transport | Long polling or webhook intake, HTTP API for the Mini App | `src/index.ts`, `src/server/http.ts` |
| Bot surface | Update handlers, flows, card rendering | `src/bot/**` |
| Domain logic | Pure gate evaluation, anti-fraud rules, settings schema | `src/core/**`, `src/domain/**` |
| Services | Orchestration with side effects (Telegram calls, persistence) | `src/services/**` |
| Persistence | Postgres schema, migrations, repositories | `src/db/**` |
| Cache | Membership cache, rate limits, locks, raid counters | `src/cache/**` |

Rules are pure functions; Telegram and the database are injected. That is why the gate engine can be tested without a network or a database.

## Access flow

**Direct join** (`chat_member` or `new_chat_members`):

1. Upsert chat and load settings.
2. Reject blocked users, flag too-new accounts.
3. Record the join, detect a raid burst.
4. Attribute the invite from `invite_link` (URL, then name).
5. Mute the member.
6. Evaluate gates: `getChatMember` per channel (cached), referral counters (cached in the DB, not in Redis).
7. Deliver an ephemeral card with progress and buttons.

**Verification** (button, `/verify`, sweeper):

1. Rate limit `verify:{chat}:{user}`.
2. Re-evaluate all signals, invalidating nothing (channel checks are cached for `MEMBER_CACHE_SECONDS`).
3. On success: mark verified, lift the restriction, emit analytics, confirm ephemerally.
4. On failure: replace the card in place with updated progress.

**Join request** (`chat_join_request`):

1. Record the request and attribute the invite.
2. Evaluate gates before the user is in the group.
3. Appoint decision through `answerChatJoinRequestQuery` when a `query_id` exists, otherwise `approveChatJoinRequest`.
4. Deliver the card or the confirmation to `user_chat_id`.

**Leave** (`chat_member` to left/kicked):

1. Mark the member left.
2. Revoke inviter credit. Referrals younger than `referralRetentionHours` become `reverted`, older ones `left`; neither counts toward the gate.

## Data model

| Table | Purpose |
| --- | --- |
| `chats` | Communities, `settings` as jsonb |
| `gate_channels` | Required channels per chat, with invite URL |
| `members` | Membership state per user and chat |
| `referrals` | Inviter → invitee attribution with status |
| `invite_links` | Per-member invite link, addressable by ref and URL |
| `join_requests` | Pending join decisions |
| `whitelist`, `blocklist` | Access exceptions |
| `events` | Funnel stream |
| `analytics_daily` | Aggregated counters per day |
| `audit_log` | Administrative actions |
| `bot_meta` | Schema version and small state |

Timestamps are `timestamptz`; daily buckets use UTC. Telegram ids are stored as `bigint` and parsed as numbers (they stay below 2^53).

## Caching

| Key | TTL | Meaning |
| --- | --- | --- |
| `member:{channel}:{user}` | 60s present, 20s absent | Channel membership |
| `verify:{chat}:{user}` | 5s | Verification cooldown |
| `raid:{chat}:{window}` | 2 windows | Join burst counter |
| `raidmode:{chat}` | 15 min | Automatic approvals paused |
| `sweep:{chat}` | recheck interval | Sweeper lock |
| `raid-alert:{chat}` | 15 min | Admin alert de-duplication |

Redis is optional. The in-memory adapter implements the same interface, so a single-node deployment works without it; locks then apply to that process only.

## Failure behaviour

- **Ephemeral delivery fails** (older client, member not addressable): falls back to a private message, then reports `failed` without posting to the group. The group never sees a gate card.
- **Telegram flood wait**: one retry with `retry_after`, then the error propagates to the handler.
- **Channel check errors** (bot removed from channel): treated as not-a-member; logged; the member sees PENDING rather than being blocked silently.
- **Database unavailable**: startup fails fast; in-flight updates are rejected by the error boundary and the member can retry.

## Security posture

- `initData` is verified with the documented HMAC scheme, compared in constant time, with a bounded age.
- Every console mutation re-checks that the caller is an administrator of that chat — the console is not trusted to send a chat id.
- Webhook intake validates the secret token header when configured.
- All user-controlled text is HTML-escaped before rendering.
