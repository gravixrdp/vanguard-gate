"""Verification, restriction and private delivery."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from telegram import ChatPermissions
from telegram.constants import ParseMode
from telegram.error import TelegramError

from app.core.gate import GateCheck, GateResult, evaluate
from app.repo import Repo
from app.telegram.ephemeral import EphemeralClient, EphemeralResult

logger = logging.getLogger(__name__)

FULL_PERMISSIONS = ChatPermissions(
    can_send_messages=True,
    can_send_audios=True,
    can_send_documents=True,
    can_send_photos=True,
    can_send_videos=True,
    can_send_video_notes=True,
    can_send_voice_notes=True,
    can_send_polls=True,
    can_send_other_messages=True,
    can_add_web_page_previews=True,
    can_invite_users=True,
    can_change_info=True,
    can_pin_messages=True,
    can_manage_topics=True,
)

MUTED_PERMISSIONS = ChatPermissions(can_send_messages=False)


@dataclass(frozen=True)
class Delivery:
    channel: str  # ephemeral | private | failed
    message_id: int | None = None
    description: str | None = None

    @property
    def delivered(self) -> bool:
        return self.channel != "failed"


class AccessService:
    def __init__(self, bot: Any, repo: Repo, ephemeral: EphemeralClient) -> None:
        self.bot = bot
        self.repo = repo
        self.ephemeral = ephemeral

    # ------------------------------------------------------------ membership
    async def check_gates(self, chat_id: int, user_id: int) -> GateResult:
        gates = await self.repo.list_gates(chat_id)
        checks: list[GateCheck] = []
        for gate in gates:
            status: str | None
            is_member: bool | None = None
            try:
                member = await self.bot.get_chat_member(
                    chat_id=gate.channel_ref, user_id=user_id
                )
                status = member.status
                is_member = getattr(member, "is_member", None)
            except TelegramError as exc:
                logger.info(
                    "gate lookup failed chat=%s channel=%s err=%s",
                    chat_id,
                    gate.channel_ref,
                    exc,
                )
                status = None
            checks.append(
                GateCheck(
                    channel_id=gate.channel_id,
                    title=gate.title or gate.channel_ref,
                    status=status,
                    is_member=is_member,
                )
            )
        return evaluate(checks)

    async def mute(self, chat_id: int, user_id: int) -> bool:
        try:
            await self.bot.restrict_chat_member(
                chat_id=chat_id,
                user_id=user_id,
                permissions=MUTED_PERMISSIONS,
                use_independent_chat_permissions=True,
            )
            return True
        except TelegramError as exc:
            logger.warning("mute failed chat=%s user=%s err=%s", chat_id, user_id, exc)
            return False

    async def unmute(self, chat_id: int, user_id: int) -> bool:
        settings = await self.repo.chat_settings(chat_id)
        permissions = FULL_PERMISSIONS if settings.mute_until_verified else MUTED_PERMISSIONS
        try:
            await self.bot.restrict_chat_member(
                chat_id=chat_id,
                user_id=user_id,
                permissions=permissions,
                use_independent_chat_permissions=True,
            )
            return True
        except TelegramError as exc:
            logger.warning("unmute failed chat=%s user=%s err=%s", chat_id, user_id, exc)
            return False

    # -------------------------------------------------------------- delivery
    async def deliver(
        self,
        chat_id: int,
        user_id: int,
        text: str,
        reply_markup: Any | None = None,
        thread_id: int | None = None,
    ) -> Delivery:
        """Private card first, then a direct message. Never a public group post."""
        settings = await self.repo.chat_settings(chat_id)

        if settings.ephemeral_cards:
            markup = reply_markup.to_dict() if hasattr(reply_markup, "to_dict") else reply_markup
            result: EphemeralResult = await self.ephemeral.send(
                chat_id=chat_id,
                receiver_user_id=user_id,
                text=text,
                reply_markup=markup,
                message_thread_id=thread_id,
            )
            if result.ok:
                return Delivery(channel="ephemeral", message_id=result.message_id)
            logger.info("ephemeral delivery failed chat=%s user=%s: %s", chat_id, user_id, result.description)

        if settings.dm_fallback:
            try:
                message = await self.bot.send_message(
                    chat_id=user_id,
                    text=text,
                    parse_mode=ParseMode.HTML,
                    reply_markup=reply_markup,
                    disable_web_page_preview=True,
                )
                return Delivery(channel="private", message_id=getattr(message, "message_id", None))
            except TelegramError as exc:
                logger.info("private fallback failed chat=%s user=%s err=%s", chat_id, user_id, exc)

        return Delivery(channel="failed", description="no private channel available")

    async def edit_card(
        self,
        chat_id: int,
        user_id: int,
        message_id: int | None,
        text: str,
        reply_markup: Any | None = None,
        delivery: Delivery | None = None,
    ) -> bool:
        if message_id is None:
            return False
        markup = reply_markup.to_dict() if hasattr(reply_markup, "to_dict") else reply_markup
        if delivery is not None and delivery.channel == "private":
            try:
                await self.bot.edit_message_text(
                    chat_id=user_id,
                    message_id=message_id,
                    text=text,
                    parse_mode=ParseMode.HTML,
                    reply_markup=reply_markup,
                )
                return True
            except TelegramError:
                return False
        result = await self.ephemeral.edit(
            chat_id=chat_id,
            receiver_user_id=user_id,
            ephemeral_message_id=message_id,
            text=text,
            reply_markup=markup,
        )
        return result.ok

    # ----------------------------------------------------------------- grant
    async def grant(self, chat_id: int, user_id: int) -> None:
        await self.repo.mark_verified(chat_id, user_id)
        await self.unmute(chat_id, user_id)
        inviter = await self.repo.credit_referral(chat_id, user_id)
        if inviter is not None:
            await self.repo.log_event(chat_id, user_id, "referral_credited", str(inviter))
        await self.repo.log_event(chat_id, user_id, "verified")
