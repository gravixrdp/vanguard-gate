# Bot API compliance

Checked against the official Bot API reference (core.telegram.org/bots/api), accessed for this
build.

## Ephemeral messages

The reference describes ephemeral messages as messages a bot sends to a single member of a
group, and documents the fields used here:

- `sendMessage` accepts `ephemeral_message_parameters`; the object carries
  `receiver_user_id` when addressing a member and `callback_query_id` when answering a button
  press. The reference notes that `receiver_user_id` and the `chat_id` parameter are optional.
- `editEphemeralMessageText` takes `chat_id`, `receiver_user_id`, `ephemeral_message_id` and
  the new content.
- `deleteEphemeralMessage` takes the same three identifiers.
- `BotCommand` has `is_ephemeral`, which marks a command whose reply is private. The bot's
  command menu does not set it, because replies are delivered explicitly through the calls
  above; `/verify` works the same way either way.
- `answerChatJoinRequestQuery` answers a join-request card from a callback.

`python-telegram-bot` 22.8 does not model these fields, so `app/telegram/ephemeral.py` posts
the JSON directly with `httpx`. Every call returns an `EphemeralResult`, never an exception,
so a rejected card cannot interrupt a handler.

## Methods used elsewhere

| Purpose | Method |
| --- | --- |
| Membership check | `getChatMember` |
| Restrict or restore | `restrictChatMember` with `use_independent_chat_permissions` |
| Remove a member | `banChatMember` then `unbanChatMember(only_if_banned)` |
| Join requests | `approveChatJoinRequest`, `declineChatJoinRequest` |
| Referral links | `createChatInviteLink` with a `name` of `ref-<user_id>` |
| Command menu | `setMyCommands`, `setMyDescription` |
| Cards and reports | `sendMessage`, `editMessageText` |

## Update types

Polling is limited to `message`, `callback_query`, `chat_member`, `my_chat_member` and
`chat_join_request`. `chat_member` is what makes reliable join detection possible: the bot
learns about a join even when `new_chat_members` is not delivered.

## Behaviour rules the bot keeps

- A private card is never replaced by a public group message. If ephemeral and direct
  delivery both fail, the bot logs the failure and posts nothing.
- Every callback is answered before any network call, so the client never shows a spinner for
  a request that is still in flight.
- Membership is read from `getChatMember` at the moment of verification, not from a cache.
- Administrators are recognised by status, or by `OWNER_IDS`, and never pass through the gate
  when `admin_bypass` is on.
