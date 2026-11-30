"""Background review: grant silent passes and close stale cards."""

from __future__ import annotations

import logging

from telegram.error import TelegramError

from app.bot.admin import scan_member
from app.bot.context import Services

logger = logging.getLogger(__name__)

SWEEP_INTERVAL_SECONDS = 600


async def sweep(services: Services) -> None:
    for chat_id in await services.repo.list_chats():
        settings = await services.repo.chat_settings(chat_id)
        pending = await services.repo.stale_pending(chat_id, settings.verify_timeout_minutes)
        for user_id in pending:
            if await scan_member(services, chat_id, user_id):
                continue
            await services.repo.log_event(chat_id, user_id, "review_expired")
            try:
                await services.access.bot.ban_chat_member(chat_id=chat_id, user_id=user_id)
                await services.access.bot.unban_chat_member(
                    chat_id=chat_id, user_id=user_id, only_if_banned=True
                )
            except TelegramError as exc:
                logger.info("expire failed chat=%s user=%s err=%s", chat_id, user_id, exc)


async def sweep_job(context) -> None:
    services: Services = context.application.bot_data["services"]
    try:
        await sweep(services)
    except Exception:
        logger.exception("sweeper failed")
