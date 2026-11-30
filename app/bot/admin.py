"""Administrator commands and the policy panel."""

from __future__ import annotations

import logging
import re

from telegram import Update
from telegram.constants import ChatType, ParseMode
from telegram.error import TelegramError
from telegram.ext import ContextTypes

from app.bot.context import Services
from app.repo import SETTING_FIELDS
from app.services.access import AccessService
from app.telegram import cards, keyboards

logger = logging.getLogger(__name__)

ADMIN_STATUSES = {"administrator", "creator"}
USERNAME_RE = re.compile(r"^@?[A-Za-z][A-Za-z0-9_]{4,31}$")
CHANNEL_URL_RE = re.compile(r"^(?:https?://)?t\.me/([A-Za-z0-9_]{4,32})/?$")


async def is_admin(update: Update, context: ContextTypes.DEFAULT_TYPE) -> bool:
    chat = update.effective_chat
    user = update.effective_user
    if chat is None or user is None:
        return False
    services: Services = context.application.bot_data["services"]
    if user.id in services.settings.owner_ids:
        return True
    if chat.type == ChatType.PRIVATE:
        return False
    try:
        member = await context.bot.get_chat_member(chat.id, user.id)
    except TelegramError:
        return False
    return member.status in ADMIN_STATUSES


def admin_required(func):
    async def wrapper(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if not await is_admin(update, context):
            await _tell(update, context, "This command is reserved for group administrators.")
            return
        await func(update, context)

    wrapper.__name__ = func.__name__
    return wrapper


async def _tell(update: Update, context: ContextTypes.DEFAULT_TYPE, text: str) -> None:
    chat = update.effective_chat
    message = update.effective_message
    if chat is None or message is None:
        return
    if chat.type == ChatType.PRIVATE:
        await message.reply_text(text, parse_mode=ParseMode.HTML)
        return
    services: Services = context.application.bot_data["services"]
    await services.ephemeral.send(
        chat_id=chat.id,
        receiver_user_id=update.effective_user.id,
        text=text,
    )


def parse_setting_callback(data: str) -> str | None:
    """Return the setting named by a `vg:set:<name>` press, or None."""
    scope, _, rest = data.partition(":")
    action, _, target = rest.partition(":")
    if scope != keyboards.CALLBACK_PREFIX or action != "set" or target not in SETTING_FIELDS:
        return None
    return target


def parse_gate_callback(data: str) -> int | None:
    """Return the channel id removed by a `vg:gate:del:<id>` press, or None."""
    scope, _, rest = data.partition(":")
    kind, _, rest = rest.partition(":")
    action, _, target = rest.partition(":")
    if scope != keyboards.CALLBACK_PREFIX or kind != "gate" or action != "del":
        return None
    return int(target) if target.isdigit() else None


def parse_channel(reference: str) -> str | None:
    value = reference.strip()
    match = CHANNEL_URL_RE.match(value)
    if match:
        return f"@{match.group(1)}"
    if USERNAME_RE.match(value):
        return value if value.startswith("@") else f"@{value}"
    return None


@admin_required
async def settings(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    await _send_panel(update, context)


async def _send_panel(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    message = update.effective_message
    if chat is None or message is None:
        return
    values = (await services.repo.chat_settings(chat.id)).__dict__
    text = cards.settings_card(chat.title or str(chat.id), values)
    await message.reply_text(
        text,
        parse_mode=ParseMode.HTML,
        reply_markup=keyboards.settings_keyboard(values),
        disable_web_page_preview=True,
    )


async def on_settings_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    query = update.callback_query
    chat = update.effective_chat
    if query is None or chat is None:
        return
    await query.answer()
    if not await is_admin(update, context):
        return

    target = parse_setting_callback(query.data or "")
    if target is not None:
        current = (await services.repo.chat_settings(chat.id)).__dict__
        await services.repo.set_setting(chat.id, target, not current[target])
        await services.repo.log_event(
            chat.id, query.from_user.id, "policy_changed", target
        )

    values = (await services.repo.chat_settings(chat.id)).__dict__
    try:
        await query.edit_message_text(
            cards.settings_card(chat.title or str(chat.id), values),
            parse_mode=ParseMode.HTML,
            reply_markup=keyboards.settings_keyboard(values),
        )
    except TelegramError:
        logger.debug("settings panel edit skipped")


@admin_required
async def gates(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    args = context.args or []
    if chat is None:
        return

    if not args or args[0].lower() == "list":
        await _send_gates(update, context)
        return

    action = args[0].lower()
    if action not in {"add", "remove"} or len(args) < 2:
        await _tell(
            update,
            context,
            "Usage: /gate add @channel, /gate remove @channel, /gate list",
        )
        return

    reference = parse_channel(args[1])
    if reference is None:
        await _tell(update, context, "That does not look like a channel username or link.")
        return

    try:
        channel = await context.bot.get_chat(reference)
    except TelegramError as exc:
        await _tell(update, context, f"Channel not reachable: {exc.message}")
        return

    if action == "add":
        try:
            bot_member = await context.bot.get_chat_member(channel.id, context.bot.id)
        except TelegramError:
            bot_member = None
        if bot_member is None or bot_member.status not in ADMIN_STATUSES:
            await _tell(
                update,
                context,
                "Add the bot as an administrator of that channel first, "
                "otherwise membership cannot be checked.",
            )
            return
        await services.repo.add_gate(
            chat.id, channel.id, reference, channel.title, update.effective_user.id
        )
        await services.repo.log_event(chat.id, update.effective_user.id, "gate_added", reference)
        await _tell(update, context, f"Required channel added: {channel.title}.")
    else:
        removed = await services.repo.remove_gate(chat.id, channel.id)
        await _tell(
            update,
            context,
            f"Required channel removed: {channel.title}."
            if removed
            else "That channel was not in the list.",
        )

    await _send_gates(update, context)


async def _send_gates(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    message = update.effective_message
    if chat is None or message is None:
        return
    list_ = await services.repo.list_gates(chat.id)
    text = cards.gates_card(chat.title or str(chat.id), list_)
    markup = (
        keyboards.gates_keyboard([(gate.channel_id, gate.title or gate.channel_ref) for gate in list_])
        if list_
        else None
    )
    await message.reply_text(
        text, parse_mode=ParseMode.HTML, reply_markup=markup, disable_web_page_preview=True
    )


async def on_gate_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    query = update.callback_query
    chat = update.effective_chat
    if query is None or chat is None:
        return
    await query.answer()
    if not await is_admin(update, context):
        return

    gate_id = parse_gate_callback(query.data or "")
    if gate_id is not None:
        await services.repo.remove_gate(chat.id, gate_id)

    list_ = await services.repo.list_gates(chat.id)
    text = cards.gates_card(chat.title or str(chat.id), list_)
    markup = (
        keyboards.gates_keyboard([(gate.channel_id, gate.title or gate.channel_ref) for gate in list_])
        if list_
        else None
    )
    try:
        await query.edit_message_text(
            text, parse_mode=ParseMode.HTML, reply_markup=markup
        )
    except TelegramError:
        logger.debug("gates panel edit skipped")


@admin_required
async def stats(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    message = update.effective_message
    if chat is None or message is None:
        return
    data = await services.repo.stats(chat.id)
    await message.reply_text(
        cards.stats_card(chat.title or str(chat.id), data),
        parse_mode=ParseMode.HTML,
        disable_web_page_preview=True,
    )


def _target_user(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int | None:
    message = update.effective_message
    if message is None:
        return None
    if message.reply_to_message is not None and message.reply_to_message.from_user:
        return message.reply_to_message.from_user.id
    args = context.args or []
    if args and args[0].lstrip("-").isdigit():
        return int(args[0])
    return None


@admin_required
async def block(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    if chat is None:
        return
    user_id = _target_user(update, context)
    if user_id is None:
        await _tell(update, context, "Reply to a member, or pass a numeric user id.")
        return
    await services.repo.block(user_id, chat.id, "manual")
    await _tell(update, context, f"Member {user_id} is blocked from this community.")
    try:
        await services.access.bot.ban_chat_member(chat_id=chat.id, user_id=user_id)
    except TelegramError:
        pass


@admin_required
async def unblock(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    if chat is None:
        return
    user_id = _target_user(update, context)
    if user_id is None:
        await _tell(update, context, "Reply to a member, or pass a numeric user id.")
        return
    removed = await services.repo.unblock(user_id, chat.id)
    await _tell(
        update,
        context,
        f"Block lifted for {user_id}." if removed else "That member was not blocked.",
    )
    try:
        await services.access.bot.unban_chat_member(chat_id=chat.id, user_id=user_id)
    except TelegramError:
        pass


@admin_required
async def sync(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    services: Services = context.application.bot_data["services"]
    chat = update.effective_chat
    if chat is None:
        return
    settings = await services.repo.chat_settings(chat.id)
    pending = await services.repo.stale_pending(chat.id, settings.verify_timeout_minutes)
    for user_id in pending:
        await scan_member(services, chat.id, user_id)
    await _tell(update, context, f"Re-checked {len(pending)} pending member(s).")


async def scan_member(services: Services, chat_id: int, user_id: int) -> bool:
    """Silently grant access when the gates are already satisfied."""
    result = await services.access.check_gates(chat_id, user_id)
    if not result.complete:
        return False
    await services.access.grant(chat_id, user_id)
    return True


async def on_help(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    from app.bot.start import start as start_handler

    await start_handler(update, context)
