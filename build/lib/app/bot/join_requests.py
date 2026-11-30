"""Join requests: review before the member enters."""

from __future__ import annotations

import logging

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.error import TelegramError
from telegram.ext import ContextTypes

from app.bot.context import Services
from app.telegram import cards

logger = logging.getLogger(__name__)


def request_keyboard(chat_id: int) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [[InlineKeyboardButton("Verify access", callback_data=f"vg:jv:{chat_id}")]]
    )


async def on_join_request(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    request = update.chat_join_request
    chat = update.effective_chat
    if request is None or chat is None:
        return

    user = request.from_user
    title = chat.title or str(chat.id)
    await services.repo.ensure_chat(chat.id, title)

    if await services.repo.is_blocked(user.id, chat.id):
        await _decline(services, chat.id, user.id)
        await services.repo.log_event(chat.id, user.id, "request_blocked")
        return

    await services.repo.touch_member(chat.id, user.id, user.username)
    await services.referrals.attribute(chat.id, user.id, request.invite_link)
    await services.repo.log_event(chat.id, user.id, "request")

    gates = await services.repo.list_gates(chat.id)
    if not gates:
        await _approve(services, chat.id, user.id)
        return

    result = await services.access.check_gates(chat.id, user.id)
    if result.complete:
        await _approve(services, chat.id, user.id)
        await services.access.grant(chat.id, user.id)
        return

    text = cards.access_card(title, user.first_name or "there", result)
    try:
        await context.bot.send_message(
            chat_id=request.user_chat_id,
            text=text,
            reply_markup=request_keyboard(chat.id),
            disable_web_page_preview=True,
        )
    except TelegramError as exc:
        logger.info("join request card failed chat=%s user=%s err=%s", chat.id, user.id, exc)


async def _approve(services: Services, chat_id: int, user_id: int) -> None:
    try:
        await services.access.bot.approve_chat_join_request(chat_id=chat_id, user_id=user_id)
        await services.repo.log_event(chat_id, user_id, "request_approved")
    except TelegramError as exc:
        logger.warning("approve failed chat=%s user=%s err=%s", chat_id, user_id, exc)


async def _decline(services: Services, chat_id: int, user_id: int) -> None:
    try:
        await services.access.bot.decline_chat_join_request(chat_id=chat_id, user_id=user_id)
    except TelegramError as exc:
        logger.info("decline failed chat=%s user=%s err=%s", chat_id, user_id, exc)
