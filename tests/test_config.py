import pytest

from app.config import ConfigError, Settings


def test_requires_a_token():
    with pytest.raises(ConfigError):
        Settings.from_env({"BOT_TOKEN": ""})


def test_rejects_malformed_token():
    with pytest.raises(ConfigError):
        Settings.from_env({"BOT_TOKEN": "not-a-token"})


def test_reads_flags_and_numbers():
    settings = Settings.from_env(
        {
            "BOT_TOKEN": "123:abc",
            "MUTE_UNTIL_VERIFIED": "false",
            "VERIFY_TIMEOUT_MINUTES": "45",
            "OWNER_IDS": "1, 2,3",
            "DATABASE_PATH": ":memory:",
        }
    )
    assert settings.mute_until_verified is False
    assert settings.verify_timeout_minutes == 45
    assert settings.owner_ids == (1, 2, 3)
    assert settings.database_path == ":memory:"


def test_bad_integer_is_reported():
    with pytest.raises(ConfigError):
        Settings.from_env({"BOT_TOKEN": "123:abc", "VERIFY_TIMEOUT_MINUTES": "soon"})


def test_bad_owner_list_is_reported():
    with pytest.raises(ConfigError):
        Settings.from_env({"BOT_TOKEN": "123:abc", "OWNER_IDS": "owner"})
