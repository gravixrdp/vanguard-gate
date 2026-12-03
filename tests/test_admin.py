import pytest

from app.bot.admin import parse_channel, parse_gate_callback, parse_setting_callback
from app.bot.members import parse_join_request_callback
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


def test_setting_callback_returns_known_setting():
    assert parse_setting_callback("vg:set:anti_raid") == "anti_raid"
    assert parse_setting_callback("vg:set:mute_until_verified") == "mute_until_verified"


@pytest.mark.parametrize(
    "data",
    ["", "vg", "vg:set", "vg:set:unknown_name", "other:set:anti_raid", "vg:gate:del:12"],
)
def test_setting_callback_rejects_other_payloads(data):
    assert parse_setting_callback(data) is None


def test_gate_callback_returns_channel_id():
    assert parse_gate_callback("vg:gate:del:123456") == 123456


@pytest.mark.parametrize(
    "data",
    ["", "vg:gate:list", "vg:gate:del:", "vg:gate:del:abc", "vg:set:anti_raid"],
)
def test_gate_callback_rejects_other_payloads(data):
    assert parse_gate_callback(data) is None


def test_join_request_callback_returns_group_id():
    assert parse_join_request_callback("vg:jv:-1001234567890") == -1001234567890


@pytest.mark.parametrize("data", ["", "vg:verify", "vg:jv:", "vg:jv:notanumber", "jv:12"])
def test_join_request_callback_rejects_other_payloads(data):
    assert parse_join_request_callback(data) is None


def test_setting_callback_returns_known_setting():
    assert parse_setting_callback("vg:set:anti_raid") == "anti_raid"
    assert parse_setting_callback("vg:set:mute_until_verified") == "mute_until_verified"


@pytest.mark.parametrize(
    "data",
    ["", "vg", "vg:set", "vg:set:unknown_name", "other:set:anti_raid", "vg:gate:del:12"],
)
def test_setting_callback_rejects_other_payloads(data):
    assert parse_setting_callback(data) is None


def test_gate_callback_returns_channel_id():
    assert parse_gate_callback("vg:gate:del:123456") == 123456


@pytest.mark.parametrize(
    "data",
    ["", "vg:gate:list", "vg:gate:del:", "vg:gate:del:abc", "vg:set:anti_raid"],
)
def test_gate_callback_rejects_other_payloads(data):
    assert parse_gate_callback(data) is None


def test_join_request_callback_returns_group_id():
    assert parse_join_request_callback("vg:jv:-1001234567890") == -1001234567890


@pytest.mark.parametrize("data", ["", "vg:verify", "vg:jv:", "vg:jv:notanumber", "jv:12"])
def test_join_request_callback_rejects_other_payloads(data):
    assert parse_join_request_callback(data) is None


def test_setting_callback_returns_known_setting():
    assert parse_setting_callback("vg:set:anti_raid") == "anti_raid"
    assert parse_setting_callback("vg:set:mute_until_verified") == "mute_until_verified"


@pytest.mark.parametrize(
    "data",
    ["", "vg", "vg:set", "vg:set:unknown_name", "other:set:anti_raid", "vg:gate:del:12"],
)
def test_setting_callback_rejects_other_payloads(data):
    assert parse_setting_callback(data) is None


def test_gate_callback_returns_channel_id():
    assert parse_gate_callback("vg:gate:del:123456") == 123456


@pytest.mark.parametrize(
    "data",
    ["", "vg:gate:list", "vg:gate:del:", "vg:gate:del:abc", "vg:set:anti_raid"],
)
def test_gate_callback_rejects_other_payloads(data):
    assert parse_gate_callback(data) is None


def test_join_request_callback_returns_group_id():
    assert parse_join_request_callback("vg:jv:-1001234567890") == -1001234567890


@pytest.mark.parametrize("data", ["", "vg:verify", "vg:jv:", "vg:jv:notanumber", "jv:12"])
def test_join_request_callback_rejects_other_payloads(data):
    assert parse_join_request_callback(data) is None
