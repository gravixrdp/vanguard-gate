import pytest
from telegram.error import TelegramError

from app.config import Settings
from app.db import Database
from app.repo import Repo
from app.services.access import AccessService
from app.telegram.ephemeral import EphemeralResult


class FakeEphemeral:
    def __init__(self, ok: bool) -> None:
        self.ok = ok
        self.calls = []

    async def send(self, **kwargs):
        self.calls.append(kwargs)
        if self.ok:
            return EphemeralResult(ok=True, message_id=10)
        return EphemeralResult.failure("Forbidden: not a member")


class FakeBot:
    def __init__(self, dm_ok: bool) -> None:
        self.dm_ok = dm_ok
        self.sent = []

    async def send_message(self, **kwargs):
        if not self.dm_ok:
            raise TelegramError("Forbidden: bot can't initiate conversation")
        self.sent.append(kwargs)
        return type("Message", (), {"message_id": 11})()


@pytest.fixture
async def repo():
    db = Database(":memory:")
    await db.connect()
    yield Repo(db, Settings(bot_token="1:test"))
    await db.close()


async def test_ephemeral_card_is_preferred(repo):
    await repo.ensure_chat(-100, "Community")
    bot = FakeBot(dm_ok=True)
    ephemeral = FakeEphemeral(ok=True)
    access = AccessService(bot, repo, ephemeral)

    delivery = await access.deliver(-100, 7, "card")

    assert delivery.channel == "ephemeral"
    assert bot.sent == []
    assert ephemeral.calls[0]["receiver_user_id"] == 7


async def test_fallback_to_private_message(repo):
    await repo.ensure_chat(-100, "Community")
    bot = FakeBot(dm_ok=True)
    access = AccessService(bot, repo, FakeEphemeral(ok=False))

    delivery = await access.deliver(-100, 7, "card")

    assert delivery.channel == "private"
    assert bot.sent[0]["chat_id"] == 7


async def test_never_posts_publicly_when_both_fail(repo):
    await repo.ensure_chat(-100, "Community")
    bot = FakeBot(dm_ok=False)
    access = AccessService(bot, repo, FakeEphemeral(ok=False))

    delivery = await access.deliver(-100, 7, "card")

    assert delivery.channel == "failed"
    assert bot.sent == []


async def test_ephemeral_can_be_disabled_per_chat(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.set_setting(-100, "ephemeral_cards", False)
    bot = FakeBot(dm_ok=True)
    ephemeral = FakeEphemeral(ok=True)
    access = AccessService(bot, repo, ephemeral)

    delivery = await access.deliver(-100, 7, "card")

    assert delivery.channel == "private"
    assert ephemeral.calls == []


async def test_grant_marks_member_and_credits_referrer(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.touch_member(-100, 7, "ada")
    await repo.record_referral(-100, 7, 5, "ref-5")

    bot = FakeBot(dm_ok=True)

    async def restrict_chat_member(**kwargs):
        return True

    bot.restrict_chat_member = restrict_chat_member
    access = AccessService(bot, repo, FakeEphemeral(ok=True))

    await access.grant(-100, 7)

    member = await repo.get_member(-100, 7)
    assert member.status == "verified"
    stats = await repo.stats(-100)
    assert stats.top_inviters == [(5, 1)]
