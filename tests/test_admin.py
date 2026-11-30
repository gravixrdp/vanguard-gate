import pytest

from app.bot.admin import parse_channel
from app.services.referrals import ReferralService


class Link:
    def __init__(self, name):
        self.name = name


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("@vanguard_news", "@vanguard_news"),
        ("vanguard_news", "@vanguard_news"),
        ("https://t.me/vanguard_news", "@vanguard_news"),
        ("t.me/vanguard_news/", "@vanguard_news"),
    ],
)
def test_channel_references_are_normalised(raw, expected):
    assert parse_channel(raw) == expected


@pytest.mark.parametrize("raw", ["", "https://example.com/channel", "ab", "@@@", "t.me/"])
def test_invalid_channel_references_are_rejected(raw):
    assert parse_channel(raw) is None


def test_referral_owner_is_read_from_link_name():
    assert ReferralService.inviter_from_link(Link("ref-42")) == 42


@pytest.mark.parametrize("name", [None, "", "promo", "ref-", "ref-abc"])
def test_unrelated_links_have_no_owner(name):
    assert ReferralService.inviter_from_link(Link(name) if name is not None else None) is None
