"""Shared domain enums, primitives, and validated building blocks matching Bithach 2.0 (R13).

Verified against:
- `database/schema.sql`
- `packages/shared/src/constants/index.ts`
- `packages/shared/src/extensions/constants.ts`
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

RoomType = Literal[
    "lecture_hall",
    "tutorial_room",
    "teaching_lab",
    "meeting_room",
    "videoconference_room",
    "sports_facility",
]

RoomStatus = Literal["available", "maintenance", "inactive"]

BookingType = Literal["class", "exam", "event", "meeting", "free_use"]

BookingStatus = Literal[
    "requested",
    "confirmed",
    "refused",
    "cancelled",
    "pending_arbitration",
]

# Equipment codes seeded in migration 002_reference_data.sql (kept open to strings if admins add more)
KNOWN_EQUIPMENT_CODES: tuple[str, ...] = (
    "projector",
    "interactive_whiteboard",
    "air_conditioning",
    "network",
    "wheelchair_access",
)

# Verified default priorities from 002_reference_data.sql (1 = highest priority)
DEFAULT_BOOKING_PRIORITIES: dict[str, int] = {
    "class": 1,
    "exam": 2,
    "event": 3,
    "meeting": 4,
    "free_use": 5,
}

# Verified blocking statuses from packages/shared/src/constants/index.ts
BLOCKING_BOOKING_STATUSES: frozenset[str] = frozenset({"confirmed", "pending_arbitration"})

# Verified under-utilization threshold from packages/shared/src/extensions/constants.ts
UNDERUTILIZED_THRESHOLD: float = 0.20


def ensure_utc(dt: datetime) -> datetime:
    """Normalize timezone-aware datetimes to UTC; reject naive datetimes."""
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError("Timestamps must be timezone-aware ISO-8601 strings (e.g. ending in Z or +01:00).")
    return dt.astimezone(timezone.utc)


class TimeWindow(BaseModel):
    """Half-open time interval [starts_at, ends_at), matching PostgreSQL tstzrange('[)')."""

    starts_at: datetime
    ends_at: datetime

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _validate_tz(cls, value: datetime) -> datetime:
        return ensure_utc(value)

    @model_validator(mode="after")
    def _validate_order(self) -> "TimeWindow":
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be strictly after starts_at")
        return self

    @property
    def duration_minutes(self) -> float:
        return (self.ends_at - self.starts_at).total_seconds() / 60.0


class RoomInput(BaseModel):
    """Room descriptor supplied by the Express backend (read-only snapshot of `rooms` + `room_equipment`)."""

    id: str = Field(..., min_length=1, max_length=128)
    code: str = Field(..., min_length=1, max_length=64)
    name: str | None = Field(default=None, max_length=160)
    building_id: str = Field(..., min_length=1, max_length=128)
    building_code: str | None = Field(default=None, max_length=64)
    department_id: str | None = Field(default=None, max_length=128)
    type: RoomType
    floor: int = Field(default=0, ge=-3, le=60)
    capacity: int = Field(..., gt=0, le=5000)
    max_capacity: int | None = Field(default=None, gt=0, le=5000)
    status: RoomStatus = "available"
    equipment: list[str] = Field(default_factory=list, max_length=50)
    area_m2: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def _validate_capacities(self) -> "RoomInput":
        if self.max_capacity is None:
            self.max_capacity = self.capacity
        elif self.max_capacity < self.capacity:
            raise ValueError("max_capacity must be >= capacity (matching rooms_max_capacity_chk)")
        # Deduplicate equipment codes deterministically
        self.equipment = sorted(set(code.strip() for code in self.equipment if code.strip()))
        return self


class ExistingBookingInput(BaseModel):
    """Existing booking snapshot from `bookings` table used for conflict detection."""

    id: str = Field(..., min_length=1, max_length=128)
    room_id: str = Field(..., min_length=1, max_length=128)
    starts_at: datetime
    ends_at: datetime
    status: BookingStatus = "confirmed"
    booking_type: BookingType = "class"
    priority: int | None = Field(default=None, ge=1, le=99)
    headcount: int | None = Field(default=None, gt=0)

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _validate_tz(cls, value: datetime) -> datetime:
        return ensure_utc(value)

    @model_validator(mode="after")
    def _validate_booking(self) -> "ExistingBookingInput":
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be strictly after starts_at")
        if self.priority is None:
            self.priority = DEFAULT_BOOKING_PRIORITIES[self.booking_type]
        return self


class RoomBlockInput(BaseModel):
    """Active maintenance/unavailability block from `room_blocks` (`released_at IS NULL`)."""

    id: str | None = Field(default=None, max_length=128)
    room_id: str = Field(..., min_length=1, max_length=128)
    starts_at: datetime
    ends_at: datetime
    reason: str | None = Field(default=None, max_length=500)
    released_at: datetime | None = None

    @field_validator("starts_at", "ends_at", "released_at")
    @classmethod
    def _validate_tz(cls, value: datetime | None) -> datetime | None:
        return ensure_utc(value) if value is not None else None

    @model_validator(mode="after")
    def _validate_window(self) -> "RoomBlockInput":
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be strictly after starts_at")
        return self

    @property
    def is_active(self) -> bool:
        return self.released_at is None


class CalendarPolicyInput(BaseModel):
    """Institution opening-hours policy (defaults match Bithach 2.0 env.ts)."""

    timezone: str = "Africa/Algiers"
    opening_hour: int = Field(default=8, ge=0, le=23)
    closing_hour: int = Field(default=19, ge=1, le=24)
    closed_weekdays: list[int] = Field(
        default_factory=lambda: [5],
        description="PostgreSQL dow convention: 0=Sunday .. 6=Saturday (5=Friday).",
    )
    enforce_opening_hours: bool = Field(
        default=False,
        description="When true, requests falling outside opening hours or on closed weekdays are treated as infeasible.",
    )

    @model_validator(mode="after")
    def _validate_policy(self) -> "CalendarPolicyInput":
        if self.closing_hour <= self.opening_hour:
            raise ValueError("closing_hour must be strictly greater than opening_hour")
        for day in self.closed_weekdays:
            if day < 0 or day > 6:
                raise ValueError("closed_weekdays entries must be integers between 0 (Sunday) and 6 (Saturday)")
        return self
