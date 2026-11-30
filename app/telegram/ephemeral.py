"""Ephemeral message transport.

Telegram lets a bot address a single member of a group so that nobody else sees
the message. That is the only delivery path this bot uses for access cards: the
card never becomes a public group message.

Reference: Bot API, "Ephemeral messages" — sendMessage with the field
`ephemeral_message_parameters` (receiver_user_id or callback_query_id), plus
editEphemeralMessageText and deleteEphemeralMessage.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

DEFAULT_BASE = "https://api.telegram.org"


@dataclass(frozen=True)
class EphemeralResult:
    ok: bool
    message_id: int | None = None
    description: str | None = None
    kind: str = "ephemeral"

    @classmethod
    def failure(cls, description: str) -> "EphemeralResult":
        return cls(ok=False, description=description)


class EphemeralClient:
    """Minimal async JSON client for the ephemeral part of the Bot API."""

    def __init__(
        self,
        token: str,
        base_url: str = DEFAULT_BASE,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._token = token
        self._base = f"{base_url.rstrip('/')}/bot{token}"
        self._client = client
        self._owns_client = client is None

    @property
    def client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=12.0)
        return self._client

    async def aclose(self) -> None:
        if self._owns_client and self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _call(self, method: str, payload: dict[str, Any]) -> dict[str, Any]:
        response = await self.client.post(f"{self._base}/{method}", json=payload)
        try:
            data = response.json()
        except ValueError:
            return {"ok": False, "description": f"{method}: HTTP {response.status_code}"}
        if not isinstance(data, dict):
            return {"ok": False, "description": f"{method}: unexpected response"}
        return data

    @staticmethod
    def _result(data: dict[str, Any]) -> EphemeralResult:
        if not data.get("ok"):
            return EphemeralResult.failure(str(data.get("description") or "request rejected"))
        result = data.get("result")
        message_id = result.get("message_id") if isinstance(result, dict) else None
        return EphemeralResult(ok=True, message_id=message_id)

    async def send(
        self,
        chat_id: int,
        receiver_user_id: int,
        text: str,
        reply_markup: dict[str, Any] | None = None,
        message_thread_id: int | None = None,
    ) -> EphemeralResult:
        payload: dict[str, Any] = {
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "ephemeral_message_parameters": {"receiver_user_id": receiver_user_id},
        }
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        if message_thread_id is not None:
            payload["message_thread_id"] = message_thread_id
        return self._result(await self._call("sendMessage", payload))

    async def reply(
        self,
        chat_id: int,
        callback_query_id: str,
        text: str,
        reply_markup: dict[str, Any] | None = None,
    ) -> EphemeralResult:
        payload: dict[str, Any] = {
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "ephemeral_message_parameters": {"callback_query_id": callback_query_id},
        }
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        return self._result(await self._call("sendMessage", payload))

    async def edit(
        self,
        chat_id: int,
        receiver_user_id: int,
        ephemeral_message_id: int,
        text: str,
        reply_markup: dict[str, Any] | None = None,
    ) -> EphemeralResult:
        payload: dict[str, Any] = {
            "chat_id": chat_id,
            "receiver_user_id": receiver_user_id,
            "ephemeral_message_id": ephemeral_message_id,
            "text": text,
            "parse_mode": "HTML",
        }
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        result = await self._call("editEphemeralMessageText", payload)
        if result.get("ok"):
            return EphemeralResult(ok=True, message_id=ephemeral_message_id)
        return EphemeralResult.failure(str(result.get("description") or "edit rejected"))

    async def delete(
        self, chat_id: int, receiver_user_id: int, ephemeral_message_id: int
    ) -> bool:
        result = await self._call(
            "deleteEphemeralMessage",
            {
                "chat_id": chat_id,
                "receiver_user_id": receiver_user_id,
                "ephemeral_message_id": ephemeral_message_id,
            },
        )
        return bool(result.get("ok"))
