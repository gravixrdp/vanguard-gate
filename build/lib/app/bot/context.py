"""Shared services object placed on the application."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.config import Settings
from app.core.antifraud import RaidGuard
from app.repo import Repo
from app.services.access import AccessService
from app.services.referrals import ReferralService
from app.telegram.ephemeral import EphemeralClient


@dataclass
class Services:
    settings: Settings
    repo: Repo
    access: AccessService
    referrals: ReferralService
    ephemeral: EphemeralClient
    guards: dict[int, RaidGuard] = field(default_factory=dict)

    def guard(self, chat_id: int) -> RaidGuard:
        guard = self.guards.get(chat_id)
        if guard is None:
            guard = RaidGuard(
                limit=self.settings.max_joins_per_minute,
                window_seconds=60,
                hold_seconds=self.settings.raid_hold_minutes * 60,
            )
            self.guards[chat_id] = guard
        return guard


def services_of(update_or_context: Any) -> Services:
    application = getattr(update_or_context, "application", None)
    if application is None:
        application = update_or_context
    return application.bot_data["services"]
