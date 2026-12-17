"""Websocket for live updates. Each outlet has a group; a user joins the groups they may see."""

from __future__ import annotations

from typing import Any

from asgiref.sync import async_to_sync
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from channels.layers import get_channel_layer

from .access import accessible_outlets, is_manager_or_owner


def outlet_group(outlet_id: int) -> str:
    return f"outlet-{outlet_id}"


class LiveConsumer(AsyncJsonWebsocketConsumer):
    groups_joined: list[str]

    async def connect(self) -> None:
        user = self.scope.get("user")
        if user is None or not user.is_authenticated or not await database_sync_to_async(is_manager_or_owner)(user):
            await self.close(code=4403)
            return
        ids = await database_sync_to_async(lambda: list(accessible_outlets(user).values_list("id", flat=True)))()
        self.groups_joined = [outlet_group(i) for i in ids]
        for group in self.groups_joined:
            await self.channel_layer.group_add(group, self.channel_name)
        await self.accept()

    async def disconnect(self, code: int) -> None:
        for group in getattr(self, "groups_joined", []):
            await self.channel_layer.group_discard(group, self.channel_name)

    async def live_event(self, event: dict[str, Any]) -> None:
        await self.send_json(event["payload"])


def broadcast(outlet_id: int, payload: dict[str, Any]) -> None:
    """Send an event to everyone watching an outlet. Never raises: live updates are best-effort."""
    layer = get_channel_layer()
    if layer is None:
        return
    try:
        async_to_sync(layer.group_send)(outlet_group(outlet_id), {"type": "live.event", "payload": payload})
    except Exception:  # noqa: BLE001
        import structlog

        structlog.get_logger("live").warning("broadcast_failed", outlet=outlet_id)
