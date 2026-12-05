"""Unit and API tests for Genetic Algorithm (GA) batch scheduling optimization."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.fixtures_synthetic import synthetic_rooms


def test_ga_generates_feasible_schedule_and_alternatives(client: TestClient) -> None:
    slots = [
        {"starts_at": "2026-03-01T08:00:00+01:00", "ends_at": "2026-03-01T10:00:00+01:00"},
        {"starts_at": "2026-03-01T10:00:00+01:00", "ends_at": "2026-03-01T12:00:00+01:00"},
        {"starts_at": "2026-03-01T14:00:00+01:00", "ends_at": "2026-03-01T16:00:00+01:00"},
    ]
    payload = {
        "rooms": synthetic_rooms(),
        "sessions": [
            {
                "request_id": "sess-1",
                "title": "Math TD",
                "headcount": 30,
                "booking_type": "class",
                "required_equipment": ["projector"],
                "preferred_building_id": "bld-sci",
                "group_id": "L2-CS",
                "candidate_slots": slots,
                "preferred_slot_index": 0,
            },
            {
                "request_id": "sess-2",
                "title": "Physics CM",
                "headcount": 90,
                "booking_type": "class",
                "required_equipment": ["projector", "network"],
                "group_id": "L2-CS",
                "candidate_slots": slots,
                "preferred_slot_index": 1,
            },
            {
                "request_id": "sess-3",
                "title": "Electronics Lab",
                "headcount": 25,
                "booking_type": "class",
                "required_equipment": ["interactive_whiteboard"],
                "candidate_slots": slots,
            },
        ],
        "ga_config": {
            "population_size": 24,
            "generations": 35,
            "random_seed": 123,
            "num_alternatives": 3,
        },
    }

    res = client.post("/api/v1/optimization/schedule", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["status"] == "feasible"
    assert body["feasible"] is True
    assert body["best_solution"] is not None
    assert body["best_solution"]["hard_violation_count"] == 0
    assert len(body["best_solution"]["assignments"]) == 3
    assert 1 <= len(body["alternatives"]) <= 3

    # Verify group_id non-overlap on best solution: sess-1 and sess-2 share L2-CS
    by_req = {a["request_id"]: a for a in body["best_solution"]["assignments"]}
    assert by_req["sess-1"]["starts_at"] != by_req["sess-2"]["starts_at"]
    assert by_req["sess-2"]["room_id"] == "room-amphi-01"
    assert by_req["sess-3"]["room_id"] == "room-lab-01"

    # Reproducibility check with identical seed
    res2 = client.post("/api/v1/optimization/schedule", json=payload)
    assert res2.status_code == 200
    assert res2.json()["best_solution"]["soft_cost"] == body["best_solution"]["soft_cost"]


def test_ga_reports_infeasible_domain_and_never_returns_invalid_solution(client: TestClient) -> None:
    payload = {
        "rooms": [r for r in synthetic_rooms() if r["id"] == "room-td-01"],
        "sessions": [
            {
                "request_id": "sess-too-large",
                "headcount": 500,  # exceeds every room capacity
                "candidate_slots": [
                    {"starts_at": "2026-03-01T08:00:00+01:00", "ends_at": "2026-03-01T10:00:00+01:00"}
                ],
            }
        ],
    }

    res = client.post("/api/v1/optimization/schedule", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "infeasible"
    assert body["feasible"] is False
    assert body["best_solution"] is None
    assert body["trace"]["termination_reason"] == "infeasible_domain"
    assert len(body["unschedulable_sessions"]) == 1


def test_ga_never_accepts_group_conflict_as_feasible(client: TestClient) -> None:
    same_slot = [{"starts_at": "2026-03-01T08:00:00+01:00", "ends_at": "2026-03-01T10:00:00+01:00"}]
    payload = {
        "rooms": [r for r in synthetic_rooms() if r["id"] in ("room-td-01", "room-amphi-01")],
        "sessions": [
            {
                "request_id": "sess-a",
                "headcount": 20,
                "group_id": "cohort-shared",
                "candidate_slots": same_slot,
            },
            {
                "request_id": "sess-b",
                "headcount": 20,
                "group_id": "cohort-shared",
                "candidate_slots": same_slot,
            },
        ],
        "ga_config": {"population_size": 16, "generations": 20, "random_seed": 7},
    }

    res = client.post("/api/v1/optimization/schedule", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "infeasible"
    assert body["feasible"] is False
    assert body["best_solution"] is None
