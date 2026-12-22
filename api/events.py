"""Live events: every log line or status change is saved to the `events` table and pushed to
any browser tab watching that run (through the SSE endpoint in routes_runs.py)."""

import asyncio
from collections import defaultdict
from typing import Any

from sqlalchemy import select

from .db import session_scope
from .models import Event


def event_to_dict(event: Event) -> dict[str, Any]:
    return {
        "id": event.id,
        "run_id": event.run_id,
        "stage": event.stage,
        "place_id": event.place_id,
        "kind": event.kind,
        "level": event.level,
        "message": event.message,
        "data": event.data or {},
        "created_at": event.created_at.isoformat() if event.created_at else None,
    }


class EventBus:
    def __init__(self) -> None:
        self._subscribers: dict[int, set[asyncio.Queue]] = defaultdict(set)
        self.loop: asyncio.AbstractEventLoop | None = None

    def subscribe(self, run_id: int) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue()
        self._subscribers[run_id].add(queue)
        return queue

    def unsubscribe(self, run_id: int, queue: asyncio.Queue) -> None:
        self._subscribers[run_id].discard(queue)
        if not self._subscribers[run_id]:
            del self._subscribers[run_id]

    def publish(self, run_id: int, payload: dict[str, Any]) -> None:
        def push() -> None:
            for queue in list(self._subscribers.get(run_id, ())):
                queue.put_nowait(payload)

        try:
            asyncio.get_running_loop()
            push()
        except RuntimeError:
            # called from a worker thread (e.g. discover() runs in one): hand it to the event loop
            if self.loop is not None:
                self.loop.call_soon_threadsafe(push)


bus = EventBus()


def record_event(
    run_id: int,
    kind: str,
    message: str = "",
    *,
    stage: str | None = None,
    place_id: str | None = None,
    level: str = "info",
    data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    with session_scope() as session:
        event = Event(
            run_id=run_id,
            kind=kind,
            message=message,
            stage=stage,
            place_id=place_id,
            level=level,
            data=data or {},
        )
        session.add(event)
        session.flush()
        session.refresh(event)
        payload = event_to_dict(event)
    bus.publish(run_id, payload)
    return payload


def load_events(run_id: int, after_id: int = 0) -> list[dict[str, Any]]:
    with session_scope() as session:
        rows = session.scalars(
            select(Event).where(Event.run_id == run_id, Event.id > after_id).order_by(Event.id)
        ).all()
        return [event_to_dict(row) for row in rows]
