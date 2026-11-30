"""Command menu registration."""

from __future__ import annotations

import logging

from telegram import BotCommand, BotCommandScopeChat, BotCommandScopeDefault, Update
from telegram.constants import ChatType
from telegram.ext import Application, ContextTypes

from app.bot.context import Services

logger = logging.getLogger(__name__)

MEMBER_COMMANDS = [
    BotCommand("start", "Open the access guide"),
    BotCommand("help", "List available commands"),
    BotCommand("invite", "Create your referral link"),
    BotCommand("status", "Check your access state"),
]

GROUP_COMMANDS = [
    BotCommand("verify", "Re-check your required channels"),
    BotCommand("invite", "Create your referral link"),
    BotCommand("status", "Check your access state"),
    BotCommand("help", "List available commands"),
]

ADMIN_COMMANDS = [
    BotCommand("settings", "Open the access policy"),
    BotCommand("gate", "Manage required channels"),
    BotCommand("stats", "Community report"),
    BotCommand("block", "Stop a member entering"),
    BotCommand("unblock", "Lift a block"),
    BotCommand("sync", "Re-check pending members"),
]


async def post_init(application: Application) -> None:
    services: Services = application.bot_data["services"]
    await application.bot.set_my_commands(MEMBER_COMMANDS, scope=BotCommandScopeDefault())
    await application.bot.set_my_description(
        "Access control for groups that care who gets in. "
        "Every access card is delivered privately."
    )
    for chat_id in await services.repo.list_chats():
        try:
            await application.bot.set_my_commands(
                GROUP_COMMANDS, scope=BotCommandScopeChat(chat_id=chat_id)
            )
        except Exception as exc:  # chat may have removed the bot
            logger.debug("command scope skipped chat=%s err=%s", chat_id, exc)


async def on_my_chat_member(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Keep the command menu accurate when the bot is added or promoted."""
    services: Services = context.application.bot_data["services"]
    change = update.my_chat_member
    chat = update.effective_chat
    if change is None or chat is None or chat.type == ChatType.PRIVATE:
        return

    if change.new_chat_member.status in {"member", "administrator"}:
        await services.repo.ensure_chat(chat.id, chat.title)
        commands = GROUP_COMMANDS if change.new_chat_member.status == "administrator" else MEMBER_COMMANDS
        try:
            await context.bot.set_my_commands(
                commands, scope=BotCommandScopeChat(chat_id=chat.id)
            )
        except Exception as exc:
            logger.debug("command scope update failed chat=%s err=%s", chat.id, exc)
