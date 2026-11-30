# Architecture

## Shape

One asyncio process, built on `python-telegram-bot` (polling), with SQLite for state. There is
no web server and no dashboard; everything a member or administrator sees is a Telegram
message, and everything the bot needs to remember is in `data/gate.db`.

```
Telegram updates
      │
      ▼
app/bot/            handlers: joins, verification, join requests, admin, commands
      │
      ├──────────► app/core/       pure rules (gate evaluation, anti-raid) — no I/O
      │
      └──────────► app/services/   access (check, deliver, grant) and referrals
                                    │
                                    ├──► app/telegram/ephemeral.py   private delivery
                                    └──► app/repo.py                 SQLite
```

## Join flow

1. `ChatMemberHandler` sees a member move from `left`/`kicked` to `member`.
2. The member is recorded, the referral link (if any) is attributed, and the raid guard is
   given the join. Two guards can stop the normal path: a blocklist entry removes the member,
   a raid hold changes the card wording.
3. If the group has gates and `mute_until_verified` is on, the member is restricted.
4. A private card is delivered: ephemeral `sendMessage` first, direct message second.
   A card is never posted to the group.
5. The member joins the channels and taps Verify. `check_gates` asks `get_chat_member` for each
   gate, `grant` restores permissions, marks the member verified and credits the referrer.
6. A background sweep runs every ten minutes: it grants access to members whose channels are
   already satisfied and removes members whose card stayed open past the review window.

## Data model

`chats` holds one row per group and the policy overrides (NULL means "inherit the default").
`gates` is the required channel list. `members` is the per-group access state. `invites` and
`referrals` record attribution, credited once per person. `blocklist`, `events` for the audit
trail, and `chats.created_at` for volume statistics.

## Decisions

- SQLite over Postgres: a group gate is low write volume, and one file removes a service to
  operate. The repository layer keeps the SQL in one module, so a Postgres port is contained.
- Ephemeral delivery lives in its own module. It is the one part of the Bot API that
  `python-telegram-bot` does not model, so it talks JSON directly and returns a result object
  instead of raising.
- Pure rules in `app/core` take plain dataclasses, which keeps the test suite free of Telegram
  objects and network calls.
