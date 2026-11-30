"""Application factory: services, handlers and background review."""

from __future__ import annotations

import logging

from telegram.ext import (
    Application,
    CallbackQueryHandler,
    ChatJoinRequestHandler,
    ChatMemberHandler,
    CommandHandler,
)

from app.bot import admin, commands, join_requests, members, start
from app.bot.context import Services
from app.config import Settings
from app.db import Database
from app.jobs import SWEEP_INTERVAL_SECONDS, sweep_job
from app.repo import Repo
from app.services.access import AccessService
from app.services.referrals import ReferralService
from app.telegram.ephemeral import EphemeralClient

logger = logging.getLogger(__name__)

ALLOWED_UPDATES = [
    "message",
    "callback_query",
    "chat_member",
    "my_chat_member",
    "chat_join_request",
]


def build_services(
    settings: Settings,
    db: Database,
    bot,
    ephemeral: EphemeralClient | None = None,
) -> Services:
    repo = Repo(db, settings)
    transport = ephemeral or EphemeralClient(settings.bot_token)
    return Services(
        settings=settings,
        repo=repo,
        access=AccessService(bot, repo, transport),
        referrals=ReferralService(bot, repo),
        ephemeral=transport,
    )


def build_application(
    settings: Settings,
    db: Database,
    ephemeral: EphemeralClient | None = None,
) -> Application:
    application = (
        Application.builder()
        .token(settings.bot_token)
        .post_init(commands.post_init)
        .build()
    )
    services = build_services(settings, db, application.bot, ephemeral)
    application.bot_data["services"] = services

    application.add_handler(CommandHandler("start", start.start))
    application.add_handler(CommandHandler("help", start.help_command))
    application.add_handler(CommandHandler("status", start.status))
    application.add_handler(CommandHandler("invite", start.invite))
    application.add_handler(CommandHandler("verify", start.verify_command))

    application.add_handler(CommandHandler("settings", admin.settings))
    application.add_handler(CommandHandler("gate", admin.gates))
    application.add_handler(CommandHandler("stats", admin.stats))
    application.add_handler(CommandHandler("block", admin.block))
    application.add_handler(CommandHandler("unblock", admin.unblock))
    application.add_handler(CommandHandler("sync", admin.sync))

    application.add_handler(
        CallbackQueryHandler(members.on_verify, pattern=r"^vg:(verify|jv:\d+)$")
    )
    application.add_handler(
        CallbackQueryHandler(
            admin.on_settings_callback, pattern=r"^vg:(set:[a-z_]+|settings)$"
        )
    )
    application.add_handler(
        CallbackQueryHandler(admin.on_gate_callback, pattern=r"^vg:gate:(del:\d+|list)$")
    )

    application.add_handler(
        ChatMemberHandler(members.on_chat_member, ChatMemberHandler.CHAT_MEMBER)
    )
    application.add_handler(
        ChatMemberHandler(commands.on_my_chat_member, ChatMemberHandler.MY_CHAT_MEMBER)
    )
    application.add_handler(ChatJoinRequestHandler(join_requests.on_join_request))

    application.add_error_handler(_on_error)

    if application.job_queue is not None:
        application.job_queue.run_repeating(
            sweep_job, interval=SWEEP_INTERVAL_SECONDS, first=120
        )
    else:
        logger.warning("job queue unavailable: install python-telegram-bot[job-queue]")

    return application


async def _on_error(update, context) -> None:
    logger.exception("handler failed: %s", context.error)
