"""Referral links and attribution."""

from __future__ import annotations

import logging
from typing import Any

from telegram.error import TelegramError

from app.repo import Repo

logger = logging.getLogger(__name__)

REF_PREFIX = "ref-"


class ReferralService:
    def __init__(self, bot: Any, repo: Repo) -> None:
        self.bot = bot
        self.repo = repo

    async def invite_link(self, chat_id: int, inviter_id: int) -> str | None:
        """Create (or reuse) a named invite link that credits this member."""
        code = f"{REF_PREFIX}{inviter_id}"
        try:
            link = await self.bot.create_chat_invite_link(
                chat_id=chat_id,
                name=code,
                creates_join_request=False,
            )
        except TelegramError as exc:
            logger.info("invite link creation failed chat=%s user=%s err=%s", chat_id, inviter_id, exc)
            return None
        await self.repo.create_invite(chat_id, inviter_id, code)
        return getattr(link, "invite_link", None)

    @staticmethod
    def inviter_from_link(invite_link: Any) -> int | None:
        if invite_link is None:
            return None
        name = getattr(invite_link, "name", None) or ""
        if not name.startswith(REF_PREFIX):
            return None
        try:
            return int(name[len(REF_PREFIX):])
        except ValueError:
            return None

    async def attribute(self, chat_id: int, invitee_id: int, invite_link: Any) -> int | None:
        inviter_id = self.inviter_from_link(invite_link)
        if inviter_id is None or inviter_id == invitee_id:
            return None
        code = f"{REF_PREFIX}{inviter_id}"
        await self.repo.record_referral(chat_id, invitee_id, inviter_id, code)
        await self.repo.bump_invite(chat_id, code)
        return inviter_id
