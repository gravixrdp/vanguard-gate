"""Inline keyboards and callback payloads."""

from __future__ import annotations

from telegram import InlineKeyboardButton, InlineKeyboardMarkup

CALLBACK_PREFIX = "vg"

SETTING_LABELS = {
    "ephemeral_cards": "Ephemeral cards",
    "dm_fallback": "Private fallback",
    "mute_until_verified": "Mute until verified",
    "approve_requests": "Review join requests",
    "anti_raid": "Anti-raid protection",
    "admin_bypass": "Administrators bypass",
}


def verify_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [[InlineKeyboardButton("Verify access", callback_data=f"{CALLBACK_PREFIX}:verify")]]
    )


def settings_keyboard(values: dict[str, object]) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    for name, label in SETTING_LABELS.items():
        mark = "On" if values.get(name) else "Off"
        rows.append(
            [
                InlineKeyboardButton(
                    f"{label}: {mark}", callback_data=f"{CALLBACK_PREFIX}:set:{name}"
                )
            ]
        )
    rows.append(
        [InlineKeyboardButton("Refresh", callback_data=f"{CALLBACK_PREFIX}:settings")]
    )
    return InlineKeyboardMarkup(rows)


def gates_keyboard(gates: list[tuple[int, str]]) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = [
        [InlineKeyboardButton(f"Remove {label}", callback_data=f"{CALLBACK_PREFIX}:gate:del:{gate_id}")]
        for gate_id, label in gates
    ]
    rows.append([InlineKeyboardButton("Refresh", callback_data=f"{CALLBACK_PREFIX}:gates")])
    return InlineKeyboardMarkup(rows)


def invite_keyboard(link: str) -> InlineKeyboardMarkup | None:
    if not link.startswith("https://t.me/"):
        return None
    return InlineKeyboardMarkup(
        [[InlineKeyboardButton("Open community", url=link)]]
    )
