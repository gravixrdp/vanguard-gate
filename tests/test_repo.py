import pytest

from app.config import Settings
from app.db import Database
from app.repo import Repo


@pytest.fixture
async def repo():
    settings = Settings(bot_token="1:test", mute_until_verified=True)
    db = Database(":memory:")
    await db.connect()
    yield Repo(db, settings)
    await db.close()


async def test_settings_inherit_defaults(repo):
    await repo.ensure_chat(-100, "Community")
    settings = await repo.chat_settings(-100)
    assert settings.mute_until_verified is True
    assert settings.verify_timeout_minutes == 180


async def test_settings_override_is_stored_per_chat(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.set_setting(-100, "mute_until_verified", False)
    await repo.set_setting(-100, "verify_timeout_minutes", 45)

    settings = await repo.chat_settings(-100)
    assert settings.mute_until_verified is False
    assert settings.verify_timeout_minutes == 45

    other = await repo.chat_settings(-200)
    assert other.mute_until_verified is True


async def test_unknown_setting_is_rejected(repo):
    await repo.ensure_chat(-100, "Community")
    with pytest.raises(ValueError):
        await repo.set_setting(-100, "not_a_setting", True)


async def test_gates_are_added_listed_and_removed(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.add_gate(-100, 111, "@news", "News", added_by=5)
    await repo.add_gate(-100, 222, "@insider", "Insider", added_by=5)

    gates = await repo.list_gates(-100)
    assert [g.channel_id for g in gates] == [111, 222]

    assert await repo.remove_gate(-100, 111) is True
    assert await repo.remove_gate(-100, 111) is False
    assert [g.channel_id for g in await repo.list_gates(-100)] == [222]


async def test_member_lifecycle(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.touch_member(-100, 7, "ada")
    assert (await repo.get_member(-100, 7)).status == "pending"

    await repo.mark_verified(-100, 7)
    member = await repo.get_member(-100, 7)
    assert member.status == "verified"
    assert member.verified_at is not None

    await repo.mark_left(-100, 7)
    assert (await repo.get_member(-100, 7)).status == "left"


async def test_referral_credits_once(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.record_referral(-100, invitee_id=7, inviter_id=5, code="ref-5")

    assert await repo.credit_referral(-100, 7) == 5
    assert await repo.credit_referral(-100, 7) is None


async def test_self_referral_is_ignored(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.record_referral(-100, invitee_id=5, inviter_id=5, code="ref-5")
    assert await repo.credit_referral(-100, 5) is None


async def test_blocklist_is_global_or_per_chat(repo):
    await repo.block(9, None, "spam")
    assert await repo.is_blocked(9, -100) is True
    assert await repo.is_blocked(9, -200) is True

    await repo.block(11, -100, "manual")
    assert await repo.is_blocked(11, -100) is True
    assert await repo.is_blocked(11, -200) is False

    assert await repo.unblock(9, -200) is True
    assert await repo.is_blocked(9, -200) is False


async def test_stale_pending_respects_age(repo):
    await repo.ensure_chat(-100, "Community")
    await repo.touch_member(-100, 1, "old")
    await repo.touch_member(-100, 2, "fresh")
    await repo.db.execute(
        "UPDATE members SET joined_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-500 minutes') "
        "WHERE user_id = 1"
    )

    stale = await repo.stale_pending(-100, 180)
    assert stale == [1]


async def test_stats_count_members_and_inviters(repo):
    await repo.ensure_chat(-100, "Community")
    for user_id in (1, 2, 3):
        await repo.touch_member(-100, user_id, None)
    await repo.mark_verified(-100, 1)
    await repo.mark_verified(-100, 2)
    await repo.record_referral(-100, 3, 1, "ref-1")
    await repo.credit_referral(-100, 3)

    stats = await repo.stats(-100)
    assert stats.total == 3
    assert stats.verified == 2
    assert stats.pending == 1
    assert stats.top_inviters == [(1, 1)]


async def test_list_chats_returns_tracked_groups(repo):
    await repo.ensure_chat(-100, "A")
    await repo.ensure_chat(-200, "B")
    assert sorted(await repo.list_chats()) == [-200, -100]
