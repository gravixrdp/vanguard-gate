# Vanguard Gate

Production-grade Telegram group access gate and growth engine. Members who join are muted, given a private access card, and unlocked automatically once every requirement is complete — without a single public message in the group.

Built on the current Bot API (10.5), including **ephemeral messages**: a bot administrator can send a message that only its receiver sees, at any time.

## What it does

- **Channel gate** — require subscription to one or many channels (public or private).
- **Invite gate** — require N verified referrals with per-member invite links and automatic credit revocation when an invitee leaves early.
- **Combined gate** — both, with a single progress model.
- **Private by default** — access cards are ephemeral; a private-message fallback covers older clients.
- **Approval-first mode** — verify `chat_join_request` before the member enters; the group stays clean.
- **Anti-raid** — join velocity detection, temporary pause of automatic approvals, admin alert.
- **Bypass rules** — administrators, whitelist, linked channel subscribers.
- **Control panel** — inline admin panel, commands, and a Mini App console with analytics.
- **Analytics** — daily counters, funnel events, conversion, top inviters.

## How access works

1. A member joins. The bot mutes them (configurable) and sends an ephemeral card: gates, progress, buttons.
2. `Verify access` re-checks `getChatMember` for every required channel plus referral counters.
3. On success the bot lifts the restriction and confirms with an ephemeral message. On failure the same card is replaced in place.
4. Members who later leave a required channel are caught by the sweeper (default: hourly) and re-gated.

## Quick start

```bash
cp .env.example .env          # add BOT_TOKEN and DATABASE_URL
npm install
npm run db:migrate
npm run dev                   # polling by default
```

Docker:

```bash
cp .env.example .env
docker compose up -d --build
```

For webhook mode set `BOT_MODE=webhook`, `PUBLIC_URL` and `WEBHOOK_SECRET`. The server exposes `POST /telegram/webhook`, `GET /healthz` and the Mini App at `/console`.

## Telegram setup

1. Create the bot with @BotFather, set the token in `BOT_TOKEN`.
2. Add the bot to your group as **administrator** with *Invite Users* and *Restrict Members*.
3. Add the bot as **administrator** to every gate channel (needed for membership checks and invite links).
4. In the channel, enable *Approve new members* if you plan to use private channels with join requests.
5. Optional: set the Mini App URL with @BotFather (`/setmenubutton`) or let the bot set the menu button when it is added.

## Commands

| Command | Where | Purpose |
| --- | --- | --- |
| `/verify` | group | Ephemeral access check, visible only to the sender |
| `/panel` | group, private | Control panel (ephemeral in groups) |
| `/stats` | group, private | Analytics for the last 30 days |
| `/gates` | group, private | List and remove gate channels |
| `/addchannel @name` | group | Add a required channel |
| `/setinvites 3` | group | Require 3 referrals |
| `/mode channels\|invites\|combined\|none` | group | Switch gate mode |
| `/whitelist <id>` / `/unwhitelist <id>` | group | Permanent access bypass |
| `/sync` | group | Re-check pending members now |
| `/help` | any | Command reference |

## Configuration

All settings are validated with zod at boot. See `.env.example` for the full list.

Key settings per chat (Mini App or panel): gate mode, invite requirement, referral credit delay, retention window, mute on join, ephemeral cards, DM fallback, approval-first entry, anti-raid threshold, bypass rules, minimum user id.

## Architecture

```
src/
  config.ts            zod-validated environment
  app.ts               dependency container
  bot/                 handlers, flows, deliveries, views (cards + keyboards)
  core/                pure gate engine and anti-fraud rules
  services/            access, verification, invite attribution
  db/                  pool, migrations, schema, repositories
  server/              fastify webhook + Mini App API + initData validation
  jobs/                membership sweeper
webapp/                Mini App console (vanilla JS, no build step)
```

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · API usage: [docs/API-COMPLIANCE.md](docs/API-COMPLIANCE.md)

## Tests

```bash
npm test                     # unit suite (gate engine, formatting, auth, delivery)
TEST_DATABASE_URL=postgres://... npm run test:db   # repository integration suite
npm run typecheck
npm run build
```

## Security

- Mini App requests are authorised with HMAC-SHA256 `initData` validation and a 24h freshness window; single-use `query_id` is preserved for replay checks at the edge.
- Webhook requests require `X-Telegram-Bot-Api-Secret-Token`.
- HTML is escaped before it reaches Telegram; only the bot's own markup is trusted.
- No secrets are logged; the logger redacts token and authorization fields.
- Rate limiting per member on verification, and per window on join velocity.

## Known limits

- Ephemeral messages are newer client features: reading them on old clients is impossible, so the DM fallback exists for delivery, not for visibility.
- Account age can only be approximated with the numeric user id (`minUserId`), because the Bot API exposes no registration date.
- If Telegram migrates a group to a supergroup, its chat id changes; re-add the bot and configure gates again.
- Live behaviour against Telegram is not covered by the test suite; tests exercise rules, formatting, authentication and persistence.
