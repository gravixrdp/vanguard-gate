"""Pure gate rules. No Telegram objects, no I/O, easy to test."""

from __future__ import annotations

from dataclasses import dataclass

PASSING_STATUSES = frozenset({"creator", "administrator", "member"})


@dataclass(frozen=True)
class GateCheck:
    channel_id: int
    title: str | None
    status: str | None = None
    is_member: bool | None = None

    @property
    def label(self) -> str:
        return (self.title or f"Channel {self.channel_id}").strip()


@dataclass(frozen=True)
class GateResult:
    passed: tuple[GateCheck, ...]
    pending: tuple[GateCheck, ...]

    @property
    def complete(self) -> bool:
        return not self.pending

    @property
    def summary(self) -> str:
        return f"{len(self.passed)}/{len(self.passed) + len(self.pending)}"


def gate_passes(check: GateCheck) -> bool:
    """A gate passes for admins, members, and restricted users who still belong."""
    if check.status in PASSING_STATUSES:
        return True
    if check.status == "restricted":
        return bool(check.is_member)
    return False


def evaluate(checks: list[GateCheck] | tuple[GateCheck, ...]) -> GateResult:
    passed = tuple(check for check in checks if gate_passes(check))
    pending = tuple(check for check in checks if not gate_passes(check))
    return GateResult(passed=passed, pending=pending)


def describe_blockers(result: GateResult) -> str:
    lines = [
        f"- <b>{escape(check.label)}</b>: not joined yet"
        for check in result.pending
        if check.status in (None, "left", "kicked")
    ]
    lines.extend(
        f"- <b>{escape(check.label)}</b>: joined but not confirmed by Telegram"
        for check in result.pending
        if check.status == "restricted" and not check.is_member
    )
    lines.extend(
        f"- <b>{escape(check.label)}</b>: membership could not be confirmed"
        for check in result.pending
        if check.status not in (None, "left", "kicked", "restricted")
    )
    return "\n".join(lines)


def escape(value: str) -> str:
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
