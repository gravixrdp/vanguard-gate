"""Runtime configuration, read once from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


class ConfigError(RuntimeError):
    """Raised when the environment cannot produce a usable configuration."""


def _flag(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer, got {raw!r}") from exc


def _ids(name: str) -> tuple[int, ...]:
    raw = os.getenv(name, "")
    values: list[int] = []
    for part in raw.replace(";", ",").split(","):
        part = part.strip()
        if not part:
            continue
        try:
            values.append(int(part))
        except ValueError as exc:
            raise ConfigError(f"{name} must be a comma separated list of user ids") from exc
    return tuple(values)


@dataclass(frozen=True)
class Settings:
    bot_token: str
    database_path: str = "data/gate.db"
    log_level: str = "INFO"
    owner_ids: tuple[int, ...] = field(default_factory=tuple)
    ephemeral_cards: bool = True
    dm_fallback: bool = True
    mute_until_verified: bool = True
    approve_requests: bool = True
    anti_raid: bool = True
    admin_bypass: bool = True
    verify_timeout_minutes: int = 180
    max_joins_per_minute: int = 15
    raid_hold_minutes: int = 10
    referral_reward_days: int = 10

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> "Settings":
        if env is not None:
            saved = dict(os.environ)
            try:
                os.environ.update(env)
                return cls.from_env()
            finally:
                os.environ.clear()
                os.environ.update(saved)

        token = os.getenv("BOT_TOKEN", "").strip()
        if not token:
            raise ConfigError("BOT_TOKEN is required")
        if ":" not in token:
            raise ConfigError("BOT_TOKEN does not look like a Telegram bot token")

        return cls(
            bot_token=token,
            database_path=os.getenv("DATABASE_PATH", "data/gate.db").strip() or "data/gate.db",
            log_level=os.getenv("LOG_LEVEL", "INFO").strip().upper() or "INFO",
            owner_ids=_ids("OWNER_IDS"),
            ephemeral_cards=_flag("EPHEMERAL_CARDS", True),
            dm_fallback=_flag("DM_FALLBACK", True),
            mute_until_verified=_flag("MUTE_UNTIL_VERIFIED", True),
            approve_requests=_flag("APPROVE_REQUESTS", True),
            anti_raid=_flag("ANTI_RAID", True),
            admin_bypass=_flag("ADMIN_BYPASS", True),
            verify_timeout_minutes=_int("VERIFY_TIMEOUT_MINUTES", 180),
            max_joins_per_minute=_int("MAX_JOINS_PER_MINUTE", 15),
            raid_hold_minutes=_int("RAID_HOLD_MINUTES", 10),
            referral_reward_days=_int("REFERRAL_REWARD_DAYS", 10),
        )
