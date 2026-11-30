# Vanguard Gate

A Telegram access gate written in Python. New members are muted on arrival and given a
private access card: Telegram shows it only to them, never to the rest of the group. The card
lists the channels they still have to join, and one tap verifies the join, restores posting
rights and credits the person whose invite link they used.

No web app, no dashboard, no external services. One Python process and one SQLite file.

## What it does

- Private access cards via the Bot API ephemeral message fields, with an optional direct
  message fallback and never a public group post.
- Channel gates: a member must join every required channel before posting.
- Mute until verified, with a configurable review window and a background sweep that closes
  cards that were never completed.
- Join-request review for communities that let people in manually.
- Referral links: a named invite link per member, credited once the referred person passes.
- Anti-raid: a join-rate guard plus profile heuristics (promotional names, spam keywords,
  missing usernames) hold suspicious arrivals.
- Blocklist, audit events, per-group policy switches and a community report.

## Quick start

```bash
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"

cp .env.example .env
# put the token from @BotFather in BOT_TOKEN

.venv/bin/python -m app.main
```

Add the bot to the group as an administrator with the rights it needs: invite users, restrict
members, delete messages. Add it as an administrator of every channel you want gated,
otherwise membership cannot be checked.

Then, in the group:

```
/gate add @your_channel
/settings
```

## Commands

Members:

| Command | Where | Effect |
| --- | --- | --- |
| `/start` | anywhere | Access guide, private in groups |
| `/verify` | group | Re-check channels and update the private card |
| `/invite` | group | Create the member's referral link |
| `/status` | group | Current access state, shown privately |

Administrators:

| Command | Effect |
| --- | --- |
| `/settings` | Policy panel with inline switches |
| `/gate add @channel` | Require a channel (a link also works) |
| `/gate remove @channel` | Stop requiring a channel |
| `/gate list` | Required channels |
| `/stats` | Members, verification rate, top inviters |
| `/block` / `/unblock` | Reply to a member or pass a user id |
| `/sync` | Re-check everyone who is still pending |

## Policy switches

Every group starts from the defaults in `.env` and keeps its own overrides in `/settings`:

- Ephemeral cards: use private access cards in the group.
- Private message fallback: send the card in a direct message when the group is unavailable.
- Mute until verified: restrict new members while their card is open.
- Review join requests: approve people through the request review flow.
- Anti-raid protection: hold joins above `MAX_JOINS_PER_MINUTE`.
- Administrators bypass gates: staff never pass through the gate.
- Review window: minutes before an unfinished card is closed.

## Private delivery

`app/telegram/ephemeral.py` is the only place that talks to the ephemeral endpoints. It sends
`sendMessage` with `ephemeral_message_parameters`, edits with `editEphemeralMessageText` and
removes with `deleteEphemeralMessage`. If Telegram rejects the call, the card goes to the
member's direct messages; if that also fails, nothing is posted and the failure is logged.
See `docs/API-COMPLIANCE.md` for the exact fields.

## Tests

```bash
.venv/bin/python -m pytest -q
```

The suite covers gate rules, anti-raid heuristics, the ephemeral payloads (against a mocked
HTTP transport), storage, delivery fallback and a full join flow. Nothing in the tests needs a
network connection or a real bot token.

## Docker

```bash
cp .env.example .env
docker compose up -d --build
```

The SQLite file lives in `./data` and survives rebuilds.

## Layout

```
app/
  bot/          handlers: joins, verification, join requests, admin, commands
  core/         pure rules: gate evaluation, anti-raid
  services/     access (checks, delivery, grant) and referrals
  telegram/     ephemeral client, copy, keyboards
  config.py     environment
  db.py         SQLite schema and connection
  repo.py       all queries
  jobs.py       background review
  main.py       entrypoint
tests/          pytest suite
docs/           architecture and API compliance notes
legacy/         retired TypeScript prototype, kept for reference only
```
