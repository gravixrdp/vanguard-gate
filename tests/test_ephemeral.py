import json

import httpx
import pytest

from app.telegram.ephemeral import EphemeralClient


def make_client(responder):
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(
            {
                "path": request.url.path,
                "payload": json.loads(request.content.decode()),
            }
        )
        return responder(request)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return EphemeralClient("123:token", client=client), seen


async def test_send_uses_ephemeral_parameters():
    client, seen = make_client(
        lambda request: httpx.Response(200, json={"ok": True, "result": {"message_id": 42}})
    )
    result = await client.send(chat_id=-100, receiver_user_id=7, text="<b>Card</b>")

    assert result.ok is True
    assert result.message_id == 42
    call = seen[0]
    assert call["path"].endswith("/sendMessage")
    payload = call["payload"]
    assert payload["chat_id"] == -100
    assert payload["ephemeral_message_parameters"] == {"receiver_user_id": 7}
    assert payload["parse_mode"] == "HTML"


async def test_callback_reply_uses_callback_query_id():
    client, seen = make_client(
        lambda request: httpx.Response(200, json={"ok": True, "result": {"message_id": 9}})
    )
    await client.reply(chat_id=-100, callback_query_id="cb-1", text="Done")

    payload = seen[0]["payload"]
    assert payload["ephemeral_message_parameters"] == {"callback_query_id": "cb-1"}


async def test_edit_targets_the_ephemeral_message():
    client, seen = make_client(lambda request: httpx.Response(200, json={"ok": True}))
    result = await client.edit(
        chat_id=-100, receiver_user_id=7, ephemeral_message_id=42, text="Updated"
    )

    assert result.ok is True
    call = seen[0]
    assert call["path"].endswith("/editEphemeralMessageText")
    assert call["payload"]["ephemeral_message_id"] == 42
    assert call["payload"]["receiver_user_id"] == 7


async def test_delete_returns_false_when_telegram_rejects():
    client, _ = make_client(
        lambda request: httpx.Response(
            400, json={"ok": False, "description": "message to delete not found"}
        )
    )
    assert await client.delete(-100, 7, 42) is False


async def test_api_error_is_reported_not_raised():
    client, _ = make_client(
        lambda request: httpx.Response(
            400, json={"ok": False, "description": "Bad Request: chat not found"}
        )
    )
    result = await client.send(chat_id=-100, receiver_user_id=7, text="x")

    assert result.ok is False
    assert result.description == "Bad Request: chat not found"


async def test_html_error_body_is_handled():
    client, _ = make_client(lambda request: httpx.Response(502, text="<html>bad gateway</html>"))
    result = await client.reply(chat_id=-100, callback_query_id="cb", text="x")

    assert result.ok is False
    assert "502" in (result.description or "")


@pytest.mark.parametrize("markup", [None, {"inline_keyboard": [[{"text": "Go", "callback_data": "vg:verify"}]]}])
async def test_markup_is_forwarded(markup):
    client, seen = make_client(lambda request: httpx.Response(200, json={"ok": True}))
    await client.send(chat_id=-100, receiver_user_id=7, text="x", reply_markup=markup)

    payload = seen[0]["payload"]
    if markup is None:
        assert "reply_markup" not in payload
    else:
        assert payload["reply_markup"] == markup
