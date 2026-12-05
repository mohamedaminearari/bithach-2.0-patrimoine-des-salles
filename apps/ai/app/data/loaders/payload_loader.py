"""Stateless payload indexing helpers for optimization requests.

The Express backend owns PostgreSQL and passes validated JSON snapshots over HTTP.
This loader indexes rooms, blocking bookings, and active room blocks in memory for O(1) lookup.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from app.api.schemas.common import (
    BLOCKING_BOOKING_STATUSES,
    ExistingBookingInput,
    RoomBlockInput,
    RoomInput,
)


@dataclass(frozen=True)
class IndexedFacilitySnapshot:
    rooms_by_id: dict[str, RoomInput]
    blocking_bookings_by_room: dict[str, list[ExistingBookingInput]]
    active_blocks_by_room: dict[str, list[RoomBlockInput]]


def load_facility_snapshot(
    rooms: list[RoomInput],
    existing_bookings: list[ExistingBookingInput],
    room_blocks: list[RoomBlockInput],
) -> IndexedFacilitySnapshot:
    """Index room inventory, blocking bookings, and active maintenance blocks by room_id."""
    rooms_by_id = {room.id: room for room in rooms}

    blocking_by_room: dict[str, list[ExistingBookingInput]] = defaultdict(list)
    for booking in existing_bookings:
        if booking.status in BLOCKING_BOOKING_STATUSES:
            blocking_by_room[booking.room_id].append(booking)

    blocks_by_room: dict[str, list[RoomBlockInput]] = defaultdict(list)
    for block in room_blocks:
        if block.is_active:
            blocks_by_room[block.room_id].append(block)

    return IndexedFacilitySnapshot(
        rooms_by_id=rooms_by_id,
        blocking_bookings_by_room=dict(blocking_by_room),
        active_blocks_by_room=dict(blocks_by_room),
    )
