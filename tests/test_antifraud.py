import pytest

from app.core.antifraud import RaidGuard, SlidingWindow, should_hold, suspicious_profile


def test_sliding_window_expires_old_events():
    window = SlidingWindow(limit=2, window_seconds=10)
    assert window.hit(0) is False
    assert window.hit(1) is False
    assert window.hit(2) is True
    assert window.hit(20) is False


def test_raid_guard_holds_then_releases():
    guard = RaidGuard(limit=2, window_seconds=60, hold_seconds=30)
    guard.observe_join(0)
    guard.observe_join(1)
    assert guard.observe_join(2) is True
    assert guard.holding(10) is True
    assert guard.remaining(10) == 22
    assert guard.holding(40) is False


def test_clean_profile_has_no_signals():
    assert suspicious_profile("alice", "Alice Gardener", is_premium=True) == []


def test_profile_signals_are_collected():
    reasons = suspicious_profile(None, "Free Crypto Airdrop")
    assert "no username" in reasons
    assert "spam keyword in display name" in reasons
    assert should_hold(reasons)


@pytest.mark.parametrize(
    "username,name,premium",
    [
        ("bob", "Bob", True),
        ("carol_dev", "Carol", False),
    ],
)
def test_normal_profiles_are_not_held(username, name, premium):
    assert should_hold(suspicious_profile(username, name, premium)) is False


def test_link_in_name_is_hard_signal():
    reasons = suspicious_profile("handle", "Join https://t.me/scam now")
    assert "promotional link in display name" in reasons
    assert should_hold(reasons)
