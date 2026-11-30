# Bot API compliance

Everything below was implemented against the official documentation at <https://core.telegram.org/bots/api> (current version 10.5) and <https://core.telegram.org/bots/webapps>. No undocumented behaviour is relied upon.

## Ephemeral messages

The requirement "in a group, only that member sees the bot's message" is an official Bot API feature, not a workaround.

| Feature | How Vanguard uses it | Reference |
| --- | --- | --- |
| `EphemeralMessageParameters.receiver_user_id` | Target of every access card | <https://core.telegram.org/bots/api#ephemeralmessageparameters> |
| `EphemeralMessageParameters.callback_query_id` | Card replacement after a button tap | same |
| `EphemeralMessageParameters.replace_callback_query_message` | Editing in place instead of stacking cards | same |
| `editEphemeralMessageText` | Updates a card for its receiver only | <https://core.telegram.org/bots/api#editephemeralmessagetext> |
| `deleteEphemeralMessage` | Removes a stale card | <https://core.telegram.org/bots/api#deleteephemeralmessage> |
| `BotCommand.is_ephemeral` | `/verify` is invisible to other members | <https://core.telegram.org/bots/api#botcommand> |

Delivery requires the bot to be an administrator in the group, which is also needed to restrict members. `sendMessage` with `ephemeral_message_parameters` returns a normal message object whose id is the ephemeral id used by edit and delete.

Implementation: `src/telegram/gateway.ts` (`sendEphemeral`, `replyEphemeralToCallback`, `editEphemeral`, `deleteEphemeral`), chosen by `src/bot/delivery.ts`.

## Membership and entry control

| Capability | Usage | Reference |
| --- | --- | --- |
| `getChatMember` | Channel subscription and admin detection; `restricted.is_member` is honoured | <https://core.telegram.org/bots/api#getchatmember> |
| `restrictChatMember` + `use_independent_chat_permissions` | Mute on join; explicit permission set on unlock | <https://core.telegram.org/bots/api#restrictchatmember> |
| `chat_member` update | Join, leave, promotion, restriction changes | <https://core.telegram.org/bots/api#chatmemberupdated> |
| `my_chat_member` update | Deployment detection, menu button setup | same |
| `chat_join_request` update | Approval-first entry | <https://core.telegram.org/bots/api#chatjoinrequest> |
| `approveChatJoinRequest` / `declineChatJoinRequest` | Classic approval path | <https://core.telegram.org/bots/api#approvechatjoinrequest> |
| `answerChatJoinRequestQuery` | Approval when a `chat_join_request_query_id` is present | <https://core.telegram.org/bots/api#answerchatjoinrequestquery> |
| `createChatInviteLink` with `name` and `creates_join_request` | Per-member referral links | <https://core.telegram.org/bots/api#createchatinvitelink> |

`allowed_updates` is set explicitly to `message`, `callback_query`, `chat_member`, `my_chat_member`, `chat_join_request` — the default set does not include membership updates.

## Mini App

Requests carry `initData` in `X-Telegram-Init-Data`. Validation follows the documented scheme:

```
data_check_string = sorted("key=value") joined by "\n" (hash excluded)
secret_key        = HMAC_SHA256(bot_token, "WebAppData")
hash              = HMAC_SHA256(data_check_string, secret_key)
```

Compared with `timingSafeEqual`, bounded by `auth_date` freshness. Reference: <https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app>.

The console is served from the same origin as the API and only calls endpoints that re-verify the caller's admin status server-side.

## Deliberate non-goals

- **No public gate message.** The group only ever sees what its own members post; the bot's gate UI is ephemeral or private.
- **No silent account-age claims.** The API exposes no registration date, so `minUserId` is documented as a heuristic and off by default.
- **No guessing of missing clients.** Where ephemeral delivery fails, the fallback is a private message; the bot never posts the card publicly as a fallback.
