"""Repository layer: every SQL statement the bot needs, in one place."""

from __future__ import annotations

from dataclasses import dataclass

from app.config import Settings
from app.db import Database

SETTING_FIELDS = (
    "ephemeral_cards",
    "dm_fallback",
    "mute_until_verified",
    "approve_requests",
    "anti_raid",
    "admin_bypass",
    "verify_timeout_minutes",
)


@dataclass(frozen=True)
class ChatSettings:
    ephemeral_cards: bool = True
    dm_fallback: bool = True
    mute_until_verified: bool = True
    approve_requests: bool = True
    anti_raid: bool = True
    admin_bypass: bool = True
    verify_timeout_minutes: int = 180


@dataclass(frozen=True)
class Gate:
    channel_id: int
    channel_ref: str
    title: str | None


@dataclass(frozen=True)
class Member:
    chat_id: int
    user_id: int
    username: str | None
    status: str
    verified_at: str | None
    invite_code: str | None


@dataclass(frozen=True)
class ChatStats:
    total: int
    verified: int
    pending: int
    joins_7d: int
    top_inviters: list[tuple[int, int]]


class Repo:
    def __init__(self, db: Database, settings: Settings) -> None:
        self.db = db
        self.settings = settings

    # ---------------------------------------------------------------- chats
    async def ensure_chat(self, chat_id: int, title: str | None) -> None:
        await self.db.execute(
            "INSERT INTO chats (chat_id, title) VALUES (?, ?) "
            "ON CONFLICT(chat_id) DO UPDATE SET title = excluded.title",
            (chat_id, title),
        )

    async def chat_title(self, chat_id: int) -> str | None:
        row = await self.db.fetchone("SELECT title FROM chats WHERE chat_id = ?", (chat_id,))
        return row["title"] if row else None

    async def list_chats(self) -> list[int]:
        rows = await self.db.fetchall("SELECT chat_id FROM chats ORDER BY created_at")
        return [int(r["chat_id"]) for r in rows]

    async def chat_settings(self, chat_id: int) -> ChatSettings:
        row = await self.db.fetchone("SELECT * FROM chats WHERE chat_id = ?", (chat_id,))
        defaults = ChatSettings(
            ephemeral_cards=self.settings.ephemeral_cards,
            dm_fallback=self.settings.dm_fallback,
            mute_until_verified=self.settings.mute_until_verified,
            approve_requests=self.settings.approve_requests,
            anti_raid=self.settings.anti_raid,
            admin_bypass=self.settings.admin_bypass,
            verify_timeout_minutes=self.settings.verify_timeout_minutes,
        )
        if row is None:
            return defaults
        values = {}
        for name in SETTING_FIELDS:
            stored = row[name]
            default = getattr(defaults, name)
            if stored is None:
                values[name] = default
            elif name == "verify_timeout_minutes":
                values[name] = int(stored)
            else:
                values[name] = bool(stored)
        return ChatSettings(**values)

    async def set_setting(self, chat_id: int, name: str, value: int | bool) -> None:
        if name not in SETTING_FIELDS:
            raise ValueError(f"unknown setting {name}")
        column = name
        if column == "verify_timeout_minutes":
            await self.db.execute(
                f"UPDATE chats SET {column} = ? WHERE chat_id = ?", (int(value), chat_id)
            )
        else:
            await self.db.execute(
                f"UPDATE chats SET {column} = ? WHERE chat_id = ?", (1 if value else 0, chat_id)
            )

    # ---------------------------------------------------------------- gates
    async def add_gate(
        self, chat_id: int, channel_id: int, channel_ref: str, title: str | None, added_by: int
    ) -> None:
        await self.db.execute(
            "INSERT INTO gates (chat_id, channel_id, channel_ref, title, added_by) "
            "VALUES (?, ?, ?, ?, ?) ON CONFLICT(chat_id, channel_id) "
            "DO UPDATE SET channel_ref = excluded.channel_ref, title = excluded.title",
            (chat_id, channel_id, channel_ref, title, added_by),
        )

    async def remove_gate(self, chat_id: int, channel_id: int) -> bool:
        existing = await self.find_gate(chat_id, channel_id)
        if existing is None:
            return False
        await self.db.execute(
            "DELETE FROM gates WHERE chat_id = ? AND channel_id = ?", (chat_id, channel_id)
        )
        return True

    async def list_gates(self, chat_id: int) -> list[Gate]:
        rows = await self.db.fetchall(
            "SELECT channel_id, channel_ref, title FROM gates WHERE chat_id = ? "
            "ORDER BY added_at",
            (chat_id,),
        )
        return [
            Gate(channel_id=r["channel_id"], channel_ref=r["channel_ref"], title=r["title"])
            for r in rows
        ]

    async def find_gate(self, chat_id: int, channel_id: int) -> Gate | None:
        row = await self.db.fetchone(
            "SELECT channel_id, channel_ref, title FROM gates "
            "WHERE chat_id = ? AND channel_id = ?",
            (chat_id, channel_id),
        )
        if row is None:
            return None
        return Gate(row["channel_id"], row["channel_ref"], row["title"])

    # -------------------------------------------------------------- members
    async def touch_member(
        self, chat_id: int, user_id: int, username: str | None, invite_code: str | None = None
    ) -> None:
        await self.db.execute(
            "INSERT INTO members (chat_id, user_id, username, invite_code) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(chat_id, user_id) DO UPDATE SET username = excluded.username",
            (chat_id, user_id, username, invite_code),
        )

    async def get_member(self, chat_id: int, user_id: int) -> Member | None:
        row = await self.db.fetchone(
            "SELECT chat_id, user_id, username, status, verified_at, invite_code "
            "FROM members WHERE chat_id = ? AND user_id = ?",
            (chat_id, user_id),
        )
        if row is None:
            return None
        return Member(
            chat_id=row["chat_id"],
            user_id=row["user_id"],
            username=row["username"],
            status=row["status"],
            verified_at=row["verified_at"],
            invite_code=row["invite_code"],
        )

    async def mark_verified(self, chat_id: int, user_id: int) -> None:
        await self.db.execute(
            "UPDATE members SET status = 'verified', verified_at = "
            "strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE chat_id = ? AND user_id = ?",
            (chat_id, user_id),
        )

    async def mark_left(self, chat_id: int, user_id: int) -> None:
        await self.db.execute(
            "UPDATE members SET status = 'left' WHERE chat_id = ? AND user_id = ?",
            (chat_id, user_id),
        )

    async def stale_pending(self, chat_id: int, older_than_minutes: int) -> list[int]:
        rows = await self.db.fetchall(
            "SELECT user_id FROM members WHERE chat_id = ? AND status = 'pending' "
            "AND joined_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)",
            (chat_id, f"-{older_than_minutes} minutes"),
        )
        return [r["user_id"] for r in rows]

    # ------------------------------------------------------------ referrals
    async def create_invite(self, chat_id: int, inviter_id: int, code: str) -> None:
        await self.db.execute(
            "INSERT INTO invites (chat_id, code, inviter_id) VALUES (?, ?, ?) "
            "ON CONFLICT(chat_id, code) DO UPDATE SET uses = invites.uses",
            (chat_id, code, inviter_id),
        )

    async def invite_owner(self, chat_id: int, code: str) -> int | None:
        row = await self.db.fetchone(
            "SELECT inviter_id FROM invites WHERE chat_id = ? AND code = ?", (chat_id, code)
        )
        return int(row["inviter_id"]) if row else None

    async def bump_invite(self, chat_id: int, code: str) -> None:
        await self.db.execute(
            "UPDATE invites SET uses = uses + 1 WHERE chat_id = ? AND code = ?", (chat_id, code)
        )

    async def record_referral(self, chat_id: int, invitee_id: int, inviter_id: int, code: str) -> None:
        if invitee_id == inviter_id:
            return
        await self.db.execute(
            "INSERT INTO referrals (chat_id, invitee_id, inviter_id, code) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(chat_id, invitee_id) DO NOTHING",
            (chat_id, invitee_id, inviter_id, code),
        )

    async def credit_referral(self, chat_id: int, invitee_id: int) -> int | None:
        row = await self.db.fetchone(
            "SELECT inviter_id FROM referrals WHERE chat_id = ? AND invitee_id = ? "
            "AND credited_at IS NULL",
            (chat_id, invitee_id),
        )
        if row is None:
            return None
        await self.db.execute(
            "UPDATE referrals SET credited_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') "
            "WHERE chat_id = ? AND invitee_id = ?",
            (chat_id, invitee_id),
        )
        return int(row["inviter_id"])

    # ------------------------------------------------------------- blocklist
    async def block(self, user_id: int, chat_id: int | None, reason: str | None) -> None:
        await self.db.execute(
            "INSERT INTO blocklist (user_id, chat_id, reason) VALUES (?, ?, ?) "
            "ON CONFLICT(user_id, chat_id) DO UPDATE SET reason = excluded.reason",
            (user_id, chat_id or 0, reason),
        )

    async def unblock(self, user_id: int, chat_id: int | None) -> bool:
        row = await self.db.fetchone(
            "SELECT 1 FROM blocklist WHERE user_id = ? AND chat_id IN (?, 0) LIMIT 1",
            (user_id, chat_id or 0),
        )
        if row is None:
            return False
        await self.db.execute(
            "DELETE FROM blocklist WHERE user_id = ? AND chat_id IN (?, 0)", (user_id, chat_id or 0)
        )
        return True

    async def is_blocked(self, user_id: int, chat_id: int | None) -> bool:
        row = await self.db.fetchone(
            "SELECT 1 FROM blocklist WHERE user_id = ? AND chat_id IN (?, 0) LIMIT 1",
            (user_id, chat_id or 0),
        )
        return row is not None

    # ---------------------------------------------------------------- events
    async def log_event(
        self, chat_id: int, user_id: int | None, kind: str, detail: str | None = None
    ) -> None:
        await self.db.execute(
            "INSERT INTO events (chat_id, user_id, kind, detail) VALUES (?, ?, ?, ?)",
            (chat_id, user_id, kind, detail),
        )

    async def stats(self, chat_id: int) -> ChatStats:
        total = await self.db.scalar(
            "SELECT COUNT(*) FROM members WHERE chat_id = ? AND status != 'left'", (chat_id,)
        )
        verified = await self.db.scalar(
            "SELECT COUNT(*) FROM members WHERE chat_id = ? AND status = 'verified'", (chat_id,)
        )
        pending = await self.db.scalar(
            "SELECT COUNT(*) FROM members WHERE chat_id = ? AND status = 'pending'", (chat_id,)
        )
        joins = await self.db.scalar(
            "SELECT COUNT(*) FROM members WHERE chat_id = ? AND joined_at >= "
            "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')",
            (chat_id,),
        )
        rows = await self.db.fetchall(
            "SELECT inviter_id, COUNT(*) AS total FROM referrals WHERE chat_id = ? "
            "AND credited_at IS NOT NULL GROUP BY inviter_id ORDER BY total DESC, inviter_id LIMIT 5",
            (chat_id,),
        )
        return ChatStats(
            total=total,
            verified=verified,
            pending=pending,
            joins_7d=joins,
            top_inviters=[(int(r["inviter_id"]), int(r["total"])) for r in rows],
        )
