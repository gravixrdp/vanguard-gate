"""Join, leave and verification handlers."""

from __future__ import annotations

import logging
import time

from telegram import Update
from telegram.constants import ChatType
from telegram.error import TelegramError
from telegram.ext import ContextTypes

from app.bot.context import Services
from app.telegram import cards, keyboards

logger = logging.getLogger(__name__)

JOINED_STATUSES = {"member", "restricted"}
LEFT_STATUSES = {"left", "kicked"}


def _is_group(chat_type: str) -> bool:
    return chat_type in (ChatType.GROUP, ChatType.SUPERGROUP)


async def on_chat_member(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    change = update.chat_member
    chat = update.effective_chat
    if change is None or chat is None or not _is_group(chat.type):
        return

    user = change.new_chat_member.user
    if user.is_bot:
        return

    was_in = change.old_chat_member.status in JOINED_STATUSES
    now_in = change.new_chat_member.status in JOINED_STATUSES

    if was_in and not now_in:
        await services.repo.mark_left(chat.id, user.id)
        await services.repo.log_event(chat.id, user.id, "left")
        return

    if not was_in and now_in:
        await handle_join(
            services,
            chat.id,
            chat.title or str(chat.id),
            user,
            invite_link=change.invite_link,
        )


async def handle_join(services: Services, chat_id: int, title: str, user, invite_link=None) -> None:
    await services.repo.ensure_chat(chat_id, title)

    if await services.repo.is_blocked(user.id, chat_id):
        await kick(services, chat_id, user.id, "blocked member")
        return

    settings = await services.repo.chat_settings(chat_id)
    held = False
    if settings.anti_raid:
        held = services.guard(chat_id).observe_join(time.time())

    await services.repo.touch_member(chat_id, user.id, user.username)
    inviter = await services.referrals.attribute(chat_id, user.id, invite_link)
    await services.repo.log_event(
        chat_id,
        user.id,
        "join_held" if held else "join",
        None if inviter is None else str(inviter),
    )

    gates = await services.repo.list_gates(chat_id)
    if not gates:
        await services.repo.log_event(chat_id, user.id, "join_open")
        return

    if settings.mute_until_verified:
        await services.access.mute(chat_id, user.id)

    name = user.first_name or user.username or "there"
    if held:
        text = cards.held_card(title, name)
    else:
        result = await services.access.check_gates(chat_id, user.id)
        text = cards.access_card(title, name, result)

    delivery = await services.access.deliver(
        chat_id=chat_id,
        user_id=user.id,
        text=text,
        reply_markup=keyboards.verify_keyboard(),
    )
    await services.repo.log_event(chat_id, user.id, f"card_{delivery.channel}")


async def kick(services: Services, chat_id: int, user_id: int, reason: str) -> None:
    try:
        await services.access.bot.ban_chat_member(chat_id=chat_id, user_id=user_id)
        await services.access.bot.unban_chat_member(
            chat_id=chat_id, user_id=user_id, only_if_banned=True
        )
        await services.repo.log_event(chat_id, user_id, "removed", reason)
    except TelegramError as exc:
        logger.warning("kick failed chat=%s user=%s err=%s", chat_id, user_id, exc)


async def on_verify(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """A member tapped Verify on their private card."""
    services: Services = context.application.bot_data["services"]
    query = update.callback_query
    if query is None or update.effective_chat is None:
        return

    chat_id = update.effective_chat.id
    user_id = query.from_user.id
    title = update.effective_chat.title or str(chat_id)
    data = query.data or ""

    await query.answer()
    if data.startswith("vg:jv:"):
        await verify_join_request(services, update, data)
        return

    result = await services.access.check_gates(chat_id, user_id)
    if result.complete:
        if await services.repo.is_blocked(user_id, chat_id):
            await _reply(services, update, cards.still_missing(title, result))
            return
        await services.access.grant(chat_id, user_id)
        await _reply(
            services,
            update,
            cards.granted_card(title, query.from_user.first_name or "there"),
            keyboard=None,
        )
        return

    await _reply(services, update, cards.still_missing(title, result), keyboards.verify_keyboard())


async def _reply(
    services: Services,
    update: Update,
    text: str,
    keyboard=None,
) -> None:
    query = update.callback_query
    chat = update.effective_chat
    if query is None or chat is None:
        return
    markup = keyboard.to_dict() if keyboard is not None else None
    result = await services.ephemeral.reply(
        chat_id=chat.id, callback_query_id=query.id, text=text, reply_markup=markup
    )
    if result.ok:
        return
    try:
        await services.access.bot.send_message(
            chat_id=query.from_user.id,
            text=text,
            reply_markup=keyboard,
        )
    except TelegramError as exc:
        logger.info("verify reply failed user=%s err=%s", query.from_user.id, exc)


def parse_join_request_callback(data: str) -> int | None:
    """Return the group id from a `vg:jv:<id>` press, or None."""
    scope, _, rest = data.partition(":")
    purpose, _, target = rest.partition(":")
    if scope != "vg" or purpose != "jv":
        return None
    try:
        return int(target)
    except ValueError:
        return None


async def verify_join_request(
    services: Services, update: Update, data: str
) -> None:
    """Private card tapped while a join request is pending."""
    query = update.callback_query
    if query is None:
        return
    target_chat = parse_join_request_callback(data)
    if target_chat is None:
        return

    result = await services.access.check_gates(target_chat, query.from_user.id)
    if not result.complete:
        await _reply(
            services,
            update,
            cards.still_missing(str(target_chat), result),
            keyboards.verify_keyboard(),
        )
        return

    try:
        await services.access.bot.approve_chat_join_request(
            chat_id=target_chat, user_id=query.from_user.id
        )
        await services.access.grant(target_chat, query.from_user.id)
        await _reply(services, update, cards.verified_dm(str(target_chat)), None)
    except TelegramError as exc:
        logger.warning(
            "approve join request failed chat=%s user=%s err=%s",
            target_chat,
            query.from_user.id,
            exc,
        )
