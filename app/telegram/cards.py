"""All user-facing copy. English only, no emoji, HTML parse mode."""

from __future__ import annotations

from app.core.gate import GateResult, describe_blockers, escape
from app.repo import ChatStats, Gate

DIVIDER = "<i>—</i>"


def access_card(community: str, name: str, result: GateResult) -> str:
    return (
        "<b>ACCESS REVIEW</b>\n"
        f"{escape(community)}\n\n"
        f"Hello {escape(name)}. Confirm the channels below to take part in this community.\n"
        "This card is private. Only you can see it.\n\n"
        "<b>Required channels</b>\n"
        f"{describe_blockers(result)}\n\n"
        f"Progress: <b>{result.summary}</b>\n\n"
        "Join each channel, then tap Verify access."
    )


def still_missing(community: str, result: GateResult) -> str:
    return (
        "<b>ACCESS PENDING</b>\n"
        f"{escape(community)}\n\n"
        "Telegram still reports these channels as incomplete:\n"
        f"{describe_blockers(result)}\n\n"
        "Progress: <b>{result.summary}</b>"
    )


def granted_card(community: str, name: str) -> str:
    return (
        "<b>ACCESS GRANTED</b>\n\n"
        f"Welcome to {escape(community)}, {escape(name)}.\n"
        "Your posting rights are active and this review is closed.\n\n"
        f"{DIVIDER}\n"
        "This card is visible only to you."
    )


def held_card(community: str, name: str) -> str:
    return (
        "<b>ACCESS HELD</b>\n"
        f"{escape(community)}\n\n"
        f"Hello {escape(name)}. New arrivals are being let in slowly right now, "
        "so your entry is on hold for a short while.\n\n"
        "Confirm the required channels in the meantime, then tap Verify access."
    )


def no_gates_card(community: str) -> str:
    return (
        "<b>ACCESS OPEN</b>\n"
        f"{escape(community)}\n\n"
        "No channels are required yet, so there is nothing to verify."
    )


def stats_card(community: str, stats: ChatStats) -> str:
    lines = [
        "<b>COMMUNITY REPORT</b>",
        escape(community),
        "",
        f"Members tracked: <b>{stats.total}</b>",
        f"Verified: <b>{stats.verified}</b>",
        f"Pending review: <b>{stats.pending}</b>",
        f"Joins in the last 7 days: <b>{stats.joins_7d}</b>",
    ]
    if stats.top_inviters:
        lines.extend(["", "<b>Top inviters</b>"])
        for index, (user_id, count) in enumerate(stats.top_inviters, start=1):
            lines.append(f"{index}. <code>{user_id}</code>: {count} verified")
    else:
        lines.extend(["", "No verified referrals yet."])
    return "\n".join(lines)


def gates_card(community: str, gates: list[Gate]) -> str:
    if not gates:
        return (
            "<b>GATE CHANNELS</b>\n"
            f"{escape(community)}\n\n"
            "No channels are required. Add one with "
            "<code>/gate add @channel</code>."
        )
    lines = ["<b>GATE CHANNELS</b>", escape(community), ""]
    for index, gate in enumerate(gates, start=1):
        label = escape(gate.title or gate.channel_ref)
        lines.append(f"{index}. <b>{label}</b> · <code>{escape(gate.channel_ref)}</code>")
    lines.extend(["", "Remove one with <code>/gate remove @channel</code>."])
    return "\n".join(lines)


def settings_card(community: str, values: dict[str, object]) -> str:
    def state(key: str) -> str:
        return "On" if values.get(key) else "Off"

    return (
        "<b>ACCESS POLICY</b>\n"
        f"{escape(community)}\n\n"
        f"Ephemeral cards: <b>{state('ephemeral_cards')}</b>\n"
        f"Private message fallback: <b>{state('dm_fallback')}</b>\n"
        f"Mute until verified: <b>{state('mute_until_verified')}</b>\n"
        f"Review join requests: <b>{state('approve_requests')}</b>\n"
        f"Anti-raid protection: <b>{state('anti_raid')}</b>\n"
        f"Administrators bypass gates: <b>{state('admin_bypass')}</b>\n"
        f"Review window: <b>{values.get('verify_timeout_minutes')} minutes</b>\n\n"
        "Tap a line to switch it."
    )


def help_card(is_admin: bool) -> str:
    lines = [
        "<b>VANGUARD GATE</b>",
        "",
        "Access control for groups that care who gets in.",
        "",
        "<b>Everyone</b>",
        "/start · open your access card in private",
        "/verify · re-check your channels in the group",
        "/invite · create your referral link",
        "/status · your current access state",
    ]
    if is_admin:
        lines.extend(
            [
                "",
                "<b>Administrators</b>",
                "/settings · policy switches",
                "/gate add @channel · require a channel",
                "/gate remove @channel · stop requiring it",
                "/gate list · required channels",
                "/stats · community report",
                "/block [user] · stop a member entering",
                "/unblock [user] · lift a block",
                "/sync · re-check everyone pending",
            ]
        )
    lines.extend(["", f"{DIVIDER}", "Private cards, referral gates and raid protection."])
    return "\n".join(lines)


def invite_card(community: str, link: str, verified: int) -> str:
    return (
        "<b>YOUR REFERRAL LINK</b>\n"
        f"{escape(community)}\n\n"
        f"<code>{escape(link)}</code>\n\n"
        "Each person who joins through it and passes review is counted in your name.\n"
        f"Confirmed referrals so far: <b>{verified}</b>"
    )


def verified_dm(community: str) -> str:
    return (
        "<b>ACCESS GRANTED</b>\n\n"
        f"Your access to {escape(community)} is active. You can post now."
    )
