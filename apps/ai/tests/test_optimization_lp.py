"""Unit and API tests for Linear Programming (MILP) room allocation."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.fixtures_synthetic import synthetic_rooms


def test_lp_prefers_tight_capacity_and_respects_hard_constraints(client: TestClient) -> None:
    payload = {
        "rooms": synthetic_rooms(),
        "requests": [
            {
                "request_id": "req-small-class",
                "title": "Algorithms TD",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 32,
                "booking_type": "class",
                "required_equipment": ["projector"],
                "preferred_building_id": "bld-sci",
            },
            {
                "request_id": "req-large-lecture",
                "title": "Operating Systems CM",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 100,
                "booking_type": "class",
                "required_equipment": ["projector", "network"],
            },
            {
                "request_id": "req-lab-session",
                "title": "Embedded Systems Lab",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 28,
                "booking_type": "class",
                "required_equipment": ["interactive_whiteboard", "network"],
            },
        ],
    }

    res = client.post("/api/v1/optimization/allocate", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["status"] == "optimal"
    assert body["feasible"] is True
    assert body["objective_value"] is not None
    assert body["metrics"]["assigned_count"] == 3
    assert body["metrics"]["unassigned_count"] == 0
    assert len(body["hard_constraints_verified"]) >= 5
    assert len(body["unknown_constraints_not_modeled"]) >= 3

    by_req = {a["request_id"]: a for a in body["assignments"]}
    assert by_req["req-small-class"]["room_id"] == "room-td-01"
    assert by_req["req-large-lecture"]["room_id"] == "room-amphi-01"
    assert by_req["req-lab-session"]["room_id"] == "room-lab-01"
    # Maintenance, inactive, and sports rooms are never assigned to academic requests
    for assignment in body["assignments"]:
        assert assignment["room_id"] not in ("room-maint-01", "room-inactive-01", "room-sport-01")


def test_lp_sports_facility_isolation(client: TestClient) -> None:
    rooms = [r for r in synthetic_rooms() if r["id"] == "room-sport-01"]

    # Non-sports request must NOT be assigned to sports_facility
    non_sports_payload = {
        "rooms": rooms,
        "requests": [
            {
                "request_id": "req-academic",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 40,
                "booking_type": "class",
            }
        ],
    }
    res_infeasible = client.post("/api/v1/optimization/allocate", json=non_sports_payload)
    assert res_infeasible.status_code == 200
    body_inf = res_infeasible.json()
    assert body_inf["status"] == "infeasible"
    assert body_inf["feasible"] is False
    assert body_inf["unassigned"][0]["blocked_by_reason_counts"].get("SPORTS_FACILITY_RESTRICTED") == 1

    # Explicit sports_facility request IS eligible
    sports_payload = {
        "rooms": rooms,
        "requests": [
            {
                "request_id": "req-sports",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 40,
                "booking_type": "event",
                "required_room_type": "sports_facility",
            }
        ],
    }
    res_ok = client.post("/api/v1/optimization/allocate", json=sports_payload)
    assert res_ok.status_code == 200
    assert res_ok.json()["status"] == "optimal"
    assert res_ok.json()["assignments"][0]["room_id"] == "room-sport-01"


def test_lp_respects_active_blocks_existing_bookings_and_half_open_boundaries(client: TestClient) -> None:
    rooms = [r for r in synthetic_rooms() if r["id"] in ("room-td-01", "room-amphi-01")]
    payload = {
        "rooms": rooms,
        "requests": [
            {
                "request_id": "req-morning",
                "starts_at": "2026-03-01T10:00:00+01:00",
                "ends_at": "2026-03-01T12:00:00+01:00",
                "headcount": 30,
            }
        ],
        "existing_bookings": [
            # Half-open consecutive booking ending at 10:00 -> does NOT conflict with 10:00-12:00!
            {
                "id": "bk-prev",
                "room_id": "room-td-01",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "status": "confirmed",
            },
            # Cancelled overlapping booking -> must NOT block room-td-01
            {
                "id": "bk-cancelled",
                "room_id": "room-td-01",
                "starts_at": "2026-03-01T10:30:00+01:00",
                "ends_at": "2026-03-01T11:30:00+01:00",
                "status": "cancelled",
            },
        ],
        "room_blocks": [
            # Released block -> must NOT block room-td-01
            {
                "id": "blk-released",
                "room_id": "room-td-01",
                "starts_at": "2026-03-01T10:00:00+01:00",
                "ends_at": "2026-03-01T12:00:00+01:00",
                "released_at": "2026-02-28T12:00:00+01:00",
            },
            # Active block on amphi -> blocks room-amphi-01
            {
                "id": "blk-active",
                "room_id": "room-amphi-01",
                "starts_at": "2026-03-01T09:00:00+01:00",
                "ends_at": "2026-03-01T11:00:00+01:00",
            },
        ],
    }

    res = client.post("/api/v1/optimization/allocate", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "optimal"
    assert body["assignments"][0]["room_id"] == "room-td-01"


def test_lp_over_nominal_capacity_warning_vs_strict_mode(client: TestClient) -> None:
    room_only = [r for r in synthetic_rooms() if r["id"] == "room-td-01"]  # capacity=35, max_capacity=40

    # Non-strict (default, matching R13): headcount=38 allowed with warning
    payload_soft = {
        "rooms": room_only,
        "requests": [
            {
                "request_id": "req-38",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 38,
            }
        ],
        "options": {"strict_nominal_capacity": False},
    }
    res_soft = client.post("/api/v1/optimization/allocate", json=payload_soft)
    assert res_soft.status_code == 200
    body_soft = res_soft.json()
    assert body_soft["status"] == "optimal"
    assert body_soft["assignments"][0]["over_nominal_capacity"] is True
    assert len(body_soft["assignments"][0]["warnings"]) == 1

    # Strict mode: headcount=38 > nominal 35 -> infeasible
    payload_strict = dict(payload_soft, options={"strict_nominal_capacity": True})
    res_strict = client.post("/api/v1/optimization/allocate", json=payload_strict)
    assert res_strict.status_code == 200
    assert res_strict.json()["status"] == "infeasible"


def test_lp_infeasible_contention_and_partial_priority_allocation(client: TestClient) -> None:
    room_only = [r for r in synthetic_rooms() if r["id"] == "room-td-01"]
    base_requests = [
        {
            "request_id": "req-free-use",
            "starts_at": "2026-03-01T08:00:00+01:00",
            "ends_at": "2026-03-01T10:00:00+01:00",
            "headcount": 20,
            "booking_type": "free_use",  # priority 5
        },
        {
            "request_id": "req-class",
            "starts_at": "2026-03-01T08:00:00+01:00",
            "ends_at": "2026-03-01T10:00:00+01:00",
            "headcount": 20,
            "booking_type": "class",  # priority 1 (highest)
        },
    ]

    # Full allocation required -> infeasible
    res_full = client.post(
        "/api/v1/optimization/allocate",
        json={"rooms": room_only, "requests": base_requests, "options": {"allow_partial_allocation": False}},
    )
    assert res_full.status_code == 200
    body_full = res_full.json()
    assert body_full["status"] == "infeasible"
    assert body_full["feasible"] is False
    assert len(body_full["unassigned"]) == 2

    # Partial allocation -> places highest-priority `class` request and explains why `free_use` was dropped
    res_partial = client.post(
        "/api/v1/optimization/allocate",
        json={"rooms": room_only, "requests": base_requests, "options": {"allow_partial_allocation": True}},
    )
    assert res_partial.status_code == 200
    body_partial = res_partial.json()
    assert body_partial["status"] == "partial_optimal"
    assert body_partial["metrics"]["assigned_count"] == 1
    assert body_partial["assignments"][0]["request_id"] == "req-class"
    assert body_partial["unassigned"][0]["request_id"] == "req-free-use"


def test_lp_opening_hours_and_group_conflict_enforcement(client: TestClient) -> None:
    rooms = [r for r in synthetic_rooms() if r["id"] in ("room-td-01", "room-amphi-01")]

    # Friday (2026-03-06 is a Friday -> PostgreSQL dow=5, closed by default)
    res_friday = client.post(
        "/api/v1/optimization/allocate",
        json={
            "rooms": rooms,
            "requests": [
                {
                    "request_id": "req-friday",
                    "starts_at": "2026-03-06T09:00:00+01:00",
                    "ends_at": "2026-03-06T11:00:00+01:00",
                    "headcount": 20,
                }
            ],
            "calendar_policy": {"enforce_opening_hours": True},
        },
    )
    assert res_friday.status_code == 200
    assert res_friday.json()["status"] == "infeasible"

    # Overlapping requests sharing group_id cannot both be scheduled
    res_group = client.post(
        "/api/v1/optimization/allocate",
        json={
            "rooms": rooms,
            "requests": [
                {
                    "request_id": "req-g1",
                    "starts_at": "2026-03-01T08:00:00+01:00",
                    "ends_at": "2026-03-01T10:00:00+01:00",
                    "headcount": 20,
                    "group_id": "cohort-L3-CS",
                },
                {
                    "request_id": "req-g2",
                    "starts_at": "2026-03-01T09:00:00+01:00",
                    "ends_at": "2026-03-01T11:00:00+01:00",
                    "headcount": 20,
                    "group_id": "cohort-L3-CS",
                },
            ],
        },
    )
    assert res_group.status_code == 200
    assert res_group.json()["status"] == "infeasible"
