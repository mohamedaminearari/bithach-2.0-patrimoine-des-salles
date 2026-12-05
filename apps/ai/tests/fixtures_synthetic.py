"""Small deterministic SYNTHETIC datasets for automated tests ONLY.

IMPORTANT:
These fixtures exist strictly to verify mathematical constraints, solver behavior,
data pipelines, and API schemas in unit/integration tests. They are NOT real
university operational data and are NEVER used to ship pre-trained production models.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone


def synthetic_rooms() -> list[dict]:
    """SYNTHETIC TEST DATA ONLY — representative Bithach 2.0 room catalog."""
    return [
        {
            "id": "room-td-01",
            "code": "TD-101",
            "name": "Tutorial Room 101",
            "building_id": "bld-sci",
            "building_code": "SCI",
            "department_id": "dept-cs",
            "type": "tutorial_room",
            "floor": 1,
            "capacity": 35,
            "max_capacity": 40,
            "status": "available",
            "equipment": ["projector", "air_conditioning"],
        },
        {
            "id": "room-amphi-01",
            "code": "AMPHI-A",
            "name": "Lecture Hall A",
            "building_id": "bld-sci",
            "building_code": "SCI",
            "department_id": "dept-cs",
            "type": "lecture_hall",
            "floor": 0,
            "capacity": 120,
            "max_capacity": 140,
            "status": "available",
            "equipment": ["projector", "network", "air_conditioning", "wheelchair_access"],
        },
        {
            "id": "room-lab-01",
            "code": "LAB-201",
            "name": "Teaching Lab 201",
            "building_id": "bld-eng",
            "building_code": "ENG",
            "department_id": "dept-ee",
            "type": "teaching_lab",
            "floor": 2,
            "capacity": 30,
            "max_capacity": 30,
            "status": "available",
            "equipment": ["projector", "network", "interactive_whiteboard"],
        },
        {
            "id": "room-sport-01",
            "code": "GYM-01",
            "name": "Sports Hall 1",
            "building_id": "bld-sport",
            "building_code": "SPT",
            "type": "sports_facility",
            "floor": 0,
            "capacity": 80,
            "max_capacity": 100,
            "status": "available",
            "equipment": ["air_conditioning"],
        },
        {
            "id": "room-maint-01",
            "code": "TD-999",
            "name": "Under Maintenance Room",
            "building_id": "bld-sci",
            "building_code": "SCI",
            "type": "tutorial_room",
            "floor": 1,
            "capacity": 50,
            "max_capacity": 55,
            "status": "maintenance",
            "equipment": ["projector", "network"],
        },
        {
            "id": "room-inactive-01",
            "code": "TD-000",
            "name": "Decommissioned Room",
            "building_id": "bld-sci",
            "building_code": "SCI",
            "type": "tutorial_room",
            "floor": 0,
            "capacity": 50,
            "max_capacity": 50,
            "status": "inactive",
            "equipment": ["projector"],
        },
    ]


def synthetic_historical_bookings(num_days: int = 28, start: date = date(2026, 1, 4)) -> list[dict]:
    """SYNTHETIC TEST DATA ONLY — deterministic daily bookings over `num_days` in Africa/Algiers (+01:00).

    Follows Bithach 2.0 calendar defaults: Friday (PostgreSQL dow=5) is closed and receives zero bookings.
    """
    algiers_tz = timezone(timedelta(hours=1))
    records: list[dict] = []

    for offset in range(num_days):
        day = start + timedelta(days=offset)
        pg_dow = (day.weekday() + 1) % 7  # 0=Sun..6=Sat
        if pg_dow == 5:  # Friday closed
            continue

        # Deterministic pattern: Sunday/Monday/Wednesday busier than Thursday/Saturday
        daily_sessions = 4 if pg_dow in (0, 1, 3) else 2
        for slot_idx in range(daily_sessions):
            s_hour = 8 + slot_idx * 2
            starts_at = datetime(day.year, day.month, day.day, s_hour, 0, tzinfo=algiers_tz)
            ends_at = starts_at + timedelta(hours=2)
            records.append(
                {
                    "starts_at": starts_at.isoformat(),
                    "ends_at": ends_at.isoformat(),
                    "room_id": "room-td-01" if slot_idx % 2 == 0 else "room-amphi-01",
                    "building_id": "bld-sci",
                    "room_type": "tutorial_room" if slot_idx % 2 == 0 else "lecture_hall",
                    "booking_type": "class",
                    "status": "confirmed",
                    "headcount": 30,
                }
            )

    # Add a cancelled booking that must be ignored when include_non_confirmed=False
    cancelled_start = datetime(start.year, start.month, start.day, 16, 0, tzinfo=algiers_tz)
    records.append(
        {
            "starts_at": cancelled_start.isoformat(),
            "ends_at": (cancelled_start + timedelta(hours=2)).isoformat(),
            "room_id": "room-td-01",
            "building_id": "bld-sci",
            "room_type": "tutorial_room",
            "booking_type": "event",
            "status": "cancelled",
            "headcount": 25,
        }
    )
    return records


def synthetic_utilization_records(n: int = 80) -> list[dict]:
    """SYNTHETIC TEST DATA ONLY — deterministic room scheduled-occupancy observations for MLP tests."""
    records: list[dict] = []
    rooms = [
        ("room-td-01", "TD-101", "bld-sci", "tutorial_room", 35, 2, 0.72),
        ("room-amphi-01", "AMPHI-A", "bld-sci", "lecture_hall", 120, 4, 0.58),
        ("room-lab-01", "LAB-201", "bld-eng", "teaching_lab", 30, 3, 0.12),  # consistently underutilized
    ]
    open_weekdays = [0, 1, 2, 3, 4, 6]  # Sun..Thu, Sat (5=Friday closed)
    hours = [8, 10, 12, 14, 16]

    for idx in range(n):
        room_id, room_code, bld_id, rtype, cap, eq_cnt, base_rate = rooms[idx % len(rooms)]
        weekday = open_weekdays[(idx // len(rooms)) % len(open_weekdays)]
        hour = hours[(idx // (len(rooms) * 2)) % len(hours)]
        month = 2 + ((idx // len(rooms)) % 3)
        is_exam = (idx % 7) == 0

        # Smooth, learnable deterministic signal bounded in [0.02, 0.98]
        morning_boost = 0.08 if hour in (8, 10) else -0.04
        exam_boost = 0.10 if is_exam else 0.0
        target_val = min(0.98, max(0.02, round(base_rate + morning_boost + exam_boost, 4)))

        fill_factor = 0.50 + 0.10 * (idx % 5)
        records.append(
            {
                "room_id": room_id,
                "room_code": room_code,
                "building_id": bld_id,
                "room_type": rtype,
                "capacity": cap,
                "equipment_count": eq_cnt,
                "weekday": weekday,
                "hour": hour,
                "month": month,
                "booking_type": "exam" if is_exam else "class",
                "declared_headcount": min(cap, max(10, int(cap * fill_factor))),
                "is_exam_period": is_exam,
                "is_open_day": True,
                "target_value": target_val,
            }
        )
    return records
