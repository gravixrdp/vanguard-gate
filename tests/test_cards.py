import pytest

from app.core.gate import GateCheck, evaluate
from app.repo import ChatStats, Gate
from app.telegram import cards


def used_blockers():
    return evaluate(
        [
            GateCheck(1, "Vanguard Announcements", status="member"),
            GateCheck(2, "Vanguard Insider", status="left"),
        ]
    )


def test_access_card_lists_only_missing_channels():
    text = cards.access_card("Vanguard Founders", "Ada", used_blockers())
    assert "ACCESS REVIEW" in text
    assert "Vanguard Insider" in text
    assert "Vanguard Announcements" not in text
    assert "1/2" in text


def test_granted_card_is_short_and_private():
    text = cards.granted_card("Vanguard Founders", "Ada")
    assert "ACCESS GRANTED" in text
    assert "only to you" in text.lower()


def test_stats_card_handles_empty_referrals():
    stats = ChatStats(total=10, verified=4, pending=6, joins_7d=2, top_inviters=[])
    text = cards.stats_card("Vanguard Founders", stats)
    assert "Members tracked: <b>10</b>" in text
    assert "No verified referrals yet." in text


def test_stats_card_ranks_inviters():
    stats = ChatStats(total=3, verified=3, pending=0, joins_7d=3, top_inviters=[(77, 5)])
    text = cards.stats_card("Vanguard Founders", stats)
    assert "<code>77</code>: 5 verified" in text


def test_gates_card_names_each_channel():
    text = cards.gates_card("Vanguard Founders", [Gate(1, "@news", "News Desk")])
    assert "News Desk" in text
    assert "@news" in text


def test_settings_card_shows_each_switch():
    values = {
        "ephemeral_cards": True,
        "dm_fallback": False,
        "mute_until_verified": True,
        "approve_requests": False,
        "anti_raid": True,
        "admin_bypass": True,
        "verify_timeout_minutes": 90,
    }
    text = cards.settings_card("Vanguard Founders", values)
    assert "Ephemeral cards: <b>On</b>" in text
    assert "Private message fallback: <b>Off</b>" in text
    assert "90 minutes" in text


def test_help_card_hides_admin_section_for_members():
    text = cards.help_card(is_admin=False)
    assert "/settings" not in text
    assert "Administrators" not in text


ALL_CARDS = [
    cards.help_card(True),
    cards.help_card(False),
    cards.access_card("Community", "Ada", used_blockers()),
    cards.still_missing("Community", used_blockers()),
    cards.granted_card("Community", "Ada"),
    cards.held_card("Community", "Ada"),
    cards.no_gates_card("Community"),
    cards.stats_card("Community", ChatStats(1, 1, 0, 1, [(1, 1)])),
    cards.gates_card("Community", [Gate(1, "@a", "A")]),
    cards.invite_card("Community", "https://t.me/+abc", 2),
    cards.verified_dm("Community"),
]


@pytest.mark.parametrize("text", ALL_CARDS)
def test_cards_are_english_and_emoji_free(text):
    assert len(text) <= 4096
    for char in text:
        assert ord(char) < 0x2100, f"unexpected pictograph {char!r} in card"
    assert not any("\u4e00" <= char <= "\u9fff" for char in text)
