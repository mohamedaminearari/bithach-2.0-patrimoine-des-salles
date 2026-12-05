"""Verified domain rules extracted from Bithach 2.0 (R13) backend and PostgreSQL schema.

Every rule here is grounded in:
- `database/schema.sql` (constraints, enums, `tstzrange('[)')`)
- `apps/api/src/modules/bookings/bookings.service.ts`
- `apps/api/src/modules/bookings/bookings.alternatives.ts`
- `apps/api/src/config/env.ts`
"""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.api.schemas.common import CalendarPolicyInput


def intervals_overlap(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    """Half-open interval overlap [a_start, a_end) ∩ [b_start, b_end) != ∅.

    Matches PostgreSQL `tstzrange(starts_at, ends_at, '[)') && ...` and
    `availability.service.ts`: consecutive slots (a_end == b_start) do NOT overlap.
    """
    return a_start < b_end and b_start < a_end


def python_weekday_to_pg_dow(py_weekday: int) -> int:
    """Convert Python `date.weekday()` (0=Mon..6=Sun) to PostgreSQL `dow` (0=Sun..6=Sat)."""
    return (py_weekday + 1) % 7


def resolve_timezone(tz_name: str) -> ZoneInfo:
    """Resolve an IANA timezone name safely, falling back to ValueError on unknown names."""
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError as exc:
        raise ValueError(f"Unknown IANA timezone: {tz_name!r}") from exc


def check_opening_hours(
    starts_at: datetime,
    ends_at: datetime,
    policy: CalendarPolicyInput,
) -> tuple[bool, str | None]:
    """Check whether [starts_at, ends_at) lies within opening hours and open weekdays.

    Mirrors `apps/api/src/modules/series/series.service.ts` lines 87-92 and 143.
    """
    tz = resolve_timezone(policy.timezone)
    local_start = starts_at.astimezone(tz)
    local_end = ends_at.astimezone(tz)

    if local_start.date() != local_end.date():
        # Allow midnight closing (24:00) only when closing_hour == 24 and local_end is 00:00 next day
        is_exact_midnight = (
            policy.closing_hour == 24
            and (local_end.date() - local_start.date()).days == 1
            and local_end.hour == 0
            and local_end.minute == 0
            and local_end.second == 0
        )
        if not is_exact_midnight:
            return False, "SLOT_SPANS_MULTIPLE_DAYS"

    pg_dow = python_weekday_to_pg_dow(local_start.weekday())
    if pg_dow in policy.closed_weekdays:
        return False, "CLOSED_WEEKDAY"

    start_minutes = local_start.hour * 60 + local_start.minute
    end_minutes = (
        24 * 60
        if local_end.date() != local_start.date()
        else local_end.hour * 60 + local_end.minute + (1 if local_end.second > 0 else 0)
    )
    open_minutes = policy.opening_hour * 60
    close_minutes = policy.closing_hour * 60

    if start_minutes < open_minutes or end_minutes > close_minutes:
        return False, "OUTSIDE_OPENING_HOURS"

    return True, None


UNKNOWN_UNIVERSITY_CONSTRAINTS: list[str] = [
    "Instructor double-booking across rooms (not enforced by R13 PostgreSQL schema; only modeled when optional `group_id` is supplied).",
    "Student cohort / academic group timetable clashes (owned externally by module R2, not stored in R13).",
    "Inter-building or inter-campus walking/travel buffers between consecutive sessions.",
    "Departmental hard room exclusivity (rooms.department_id defines management scope in R13, not a hard booking block).",
    "Approval workflow and priority arbitration outcomes (governed exclusively by the Express backend and human arbitrators).",
]
