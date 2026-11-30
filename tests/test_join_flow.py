import pytest

from app.bot.context import Services
from app.bot.members import handle_join
from app.config import Settings
from app.db import Database
from app.repo import Repo
from app.services.access import AccessService
from app.services.referrals import ReferralService
from app.telegram.ephemeral import EphemeralResult


class StubUser:
    def __init__(self, user_id=7, username="ada"):
        self.id = user_id
        self.username = username
        self.first_name = "Ada"
        self.is_bot = False


class StubMember:
    def __init__(self, status, is_member=None):
        self.status = status
        self.is_member = is_member


class FakeEphemeral:
    def __init__(self):
        self.sent = []

    async def send(self, **kwargs):
        self.sent.append(kwargs)
        return EphemeralResult(ok=True, message_id=99)


class FakeBot:
    def __init__(self, statuses=None):
        self.statuses = statuses or {}
        self.muted = []
        self.dm = []
        self.banned = []

    async def restrict_chat_member(self, **kwargs):
        self.muted.append(kwargs)
        return True

    async def get_chat_member(self, chat_id, user_id):
        return StubMember(self.statuses.get(chat_id, "left"))

    async def send_message(self, **kwargs):
        self.dm.append(kwargs)
        raise AssertionError("a group card must never be posted publicly")

    async def ban_chat_member(self, **kwargs):
        self.banned.append(kwargs)

    async def unban_chat_member(self, **kwargs):
        return True

    async def create_chat_invite_link(self, **kwargs):
        return None


@pytest.fixture
async def services():
    db = Database(":memory:")
    await db.connect()
    settings = Settings(bot_token="1:test")
    repo = Repo(db, settings)
    bot = FakeBot({"@news": "member", "@insider": "left"})
    ephemeral = FakeEphemeral()
    yield Services(
        settings=settings,
        repo=repo,
        access=AccessService(bot, repo, ephemeral),
        referrals=ReferralService(bot, repo),
        ephemeral=ephemeral,
    )
    await db.close()


async def test_join_is_muted_and_card_is_private(services):
    await services.repo.ensure_chat(-100, "Community")
    await services.repo.add_gate(-100, 1, "@news", "News", added_by=1)
    await services.repo.add_gate(-100, 2, "@insider", "Insider", added_by=1)

    await handle_join(services, -100, "Community", StubUser())

    assert services.access.bot.muted, "new member must be muted before verifying"
    assert len(services.ephemeral.sent) == 1
    card = services.ephemeral.sent[0]
    assert card["receiver_user_id"] == 7
    assert "ACCESS REVIEW" in card["text"]
    assert "Insider" in card["text"]
    assert "News" not in card["text"].split("Required channels")[1].split("Progress")[0]
    assert card["reply_markup"]["inline_keyboard"][0][0]["callback_data"] == "vg:verify"


async def test_join_without_gates_is_left_alone(services):
    await services.repo.ensure_chat(-100, "Community")

    await handle_join(services, -100, "Community", StubUser())

    assert services.access.bot.muted == []
    assert services.ephemeral.sent == []


async def test_blocked_member_is_removed(services):
    await services.repo.ensure_chat(-100, "Community")
    await services.repo.block(7, -100, "manual")

    await handle_join(services, -100, "Community", StubUser())

    assert services.access.bot.banned[0]["user_id"] == 7
    assert services.ephemeral.sent == []


async def test_referral_link_is_attributed_on_join(services):
    await services.repo.ensure_chat(-100, "Community")

    class Link:
        name = "ref-42"

    await handle_join(services, -100, "Community", StubUser(), invite_link=Link())

    inviter = await services.repo.credit_referral(-100, 7)
    assert inviter == 42


async def test_anti_raid_holds_fast_joins(services):
    await services.repo.ensure_chat(-100, "Community")
    await services.repo.add_gate(-100, 1, "@news", "News", added_by=1)
    services.settings = Settings(bot_token="1:test", max_joins_per_minute=1)

    await handle_join(services, -100, "Community", StubUser(1, "a"))
    await handle_join(services, -100, "Community", StubUser(2, "b"))

    assert "ACCESS HELD" in services.ephemeral.sent[-1]["text"]
