"""Member-facing commands."""

from __future__ import annotations

import logging

from telegram import Update
from telegram.constants import ChatType, ParseMode
from telegram.error import TelegramError
from telegram.ext import ContextTypes

from app.bot.admin import is_admin
from app.bot.context import Services
from app.telegram import cards, keyboards

logger = logging.getLogger(__name__)


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    message = update.effective_message
    chat = update.effective_chat
    if message is None or chat is None or update.effective_user is None:
        return

    admin = chat.type != ChatType.PRIVATE and await is_admin(update, context)
    text = cards.help_card(is_admin=admin)

    if chat.type == ChatType.PRIVATE:
        await message.reply_text(text, parse_mode=ParseMode.HTML, disable_web_page_preview=True)
        return

    await services.ephemeral.send(
        chat_id=chat.id,
        receiver_user_id=update.effective_user.id,
        text=text,
    )


async def help_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await start(update, context)


async def status(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    user = update.effective_user
    message = update.effective_message
    if chat is None or user is None or message is None:
        return

    if chat.type == ChatType.PRIVATE:
        await message.reply_text(
            "<b>YOUR ACCESS</b>\n\nOpen the group and use /verify to refresh your card.",
            parse_mode=ParseMode.HTML,
        )
        return

    member = await services.repo.get_member(chat.id, user.id)
    if member is None:
        text = "<b>NO RECORD</b>\n\nYou are not in this community's review list."
    elif member.status == "verified":
        text = "<b>ACCESS ACTIVE</b>\n\nYour posting rights are confirmed."
    else:
        result = await services.access.check_gates(chat.id, user.id)
        text = cards.still_missing(chat.title or str(chat.id), result) if not result.complete else (
            "<b>READY</b>\n\nEvery required channel is confirmed. Tap Verify access."
        )
    await services.ephemeral.send(
        chat_id=chat.id,
        receiver_user_id=user.id,
        text=text,
        reply_markup=keyboards.verify_keyboard().to_dict(),
    )


async def verify_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    user = update.effective_user
    if chat is None or user is None or chat.type == ChatType.PRIVATE:
        if update.effective_message is not None:
            await update.effective_message.reply_text(
                "Open the group and tap Verify access on your private card.",
            )
        return

    title = chat.title or str(chat.id)
    result = await services.access.check_gates(chat.id, user.id)
    if result.complete:
        await services.access.grant(chat.id, user.id)
        text = cards.granted_card(title, user.first_name or "there")
        keyboard = None
    else:
        text = cards.still_missing(title, result)
        keyboard = keyboards.verify_keyboard().to_dict()

    await services.ephemeral.send(
        chat_id=chat.id,
        receiver_user_id=user.id,
        text=text,
        reply_markup=keyboard,
    )


async def invite(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    user = update.effective_user
    if chat is None or user is None:
        return

    if chat.type == ChatType.PRIVATE:
        if update.effective_message is not None:
            await update.effective_message.reply_text(
                "Use /invite inside the group to create your referral link."
            )
        return

    link = await services.referrals.invite_link(chat.id, user.id)
    if link is None:
        text = (
            "<b>REFERRAL LINK UNAVAILABLE</b>\n\n"
            "The bot needs the Invite Users right in this group."
        )
        await services.ephemeral.send(chat_id=chat.id, receiver_user_id=user.id, text=text)
        return

    stats = await services.repo.stats(chat.id)
    verified = next((count for inviter, count in stats.top_inviters if inviter == user.id), 0)
    text = cards.invite_card(chat.title or str(chat.id), link, verified)
    try:
        await services.ephemeral.send(
            chat_id=chat.id,
            receiver_user_id=user.id,
            text=text,
            reply_markup=keyboards.invite_keyboard(link),
        )
    except TelegramError as exc:
        logger.info("invite card failed chat=%s user=%s err=%s", chat.id, user.id, exc)
