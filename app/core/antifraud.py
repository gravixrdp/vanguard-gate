"""Anti-raid and anti-fraud heuristics, kept pure and clock-injectable."""

from __future__ import annotations

import re
from collections import deque

LINK_PATTERN = re.compile(r"(https?://|t\.me/|www\.)", re.IGNORECASE)
DIGIT_RUN = re.compile(r"\d{5,}")
SPAM_PATTERN = re.compile(
    r"(free\s*(crypto|money|gift)|airdrop|casino|betting|porn|onlyfans|investment\s*plan)",
    re.IGNORECASE,
)


class SlidingWindow:
    """Counts events inside a rolling window without growing forever."""

    def __init__(self, limit: int, window_seconds: float) -> None:
        self.limit = max(1, limit)
        self.window = float(window_seconds)
        self._events: deque[float] = deque()

    def _trim(self, now: float) -> None:
        cutoff = now - self.window
        while self._events and self._events[0] <= cutoff:
            self._events.popleft()
        while len(self._events) > self.limit * 4:
            self._events.popleft()

    def hit(self, now: float) -> bool:
        """Record an event and report whether the limit is now exceeded."""
        self._trim(now)
        self._events.append(now)
        return len(self._events) > self.limit

    @property
    def count(self) -> int:
        return len(self._events)

    def reset(self) -> None:
        self._events.clear()


class RaidGuard:
    """Raises a temporary hold when joins arrive faster than the gate can handle."""

    def __init__(self, limit: int, window_seconds: float, hold_seconds: float) -> None:
        self.window = SlidingWindow(limit, window_seconds)
        self.hold_seconds = float(hold_seconds)
        self._hold_until = 0.0

    def observe_join(self, now: float) -> bool:
        if self.window.hit(now):
            self._hold_until = max(self._hold_until, now + self.hold_seconds)
            return True
        return self.holding(now)

    def holding(self, now: float) -> bool:
        return now < self._hold_until

    def remaining(self, now: float) -> int:
        return max(0, int(self._hold_until - now))


def suspicious_profile(
    username: str | None, display_name: str | None, is_premium: bool = False
) -> list[str]:
    """Signals that a fresh account is worth watching. Empty list means clean."""
    reasons: list[str] = []
    name = (display_name or "").strip()
    handle = (username or "").strip()

    if not handle:
        reasons.append("no username")
    if name and LINK_PATTERN.search(name):
        reasons.append("promotional link in display name")
    if name and DIGIT_RUN.search(name):
        reasons.append("long digit run in display name")
    if name and SPAM_PATTERN.search(name):
        reasons.append("spam keyword in display name")
    if handle and SPAM_PATTERN.search(handle):
        reasons.append("spam keyword in username")
    if not is_premium and handle and len(handle) > 24:
        reasons.append("unusually long username")
    return reasons


HARD_SIGNALS = frozenset(
    {
        "promotional link in display name",
        "spam keyword in display name",
        "spam keyword in username",
    }
)


def should_hold(reasons: list[str]) -> bool:
    """Two independent signals, or one hard signal, pauses the join."""
    return len(reasons) >= 2 or any(reason in HARD_SIGNALS for reason in reasons)
