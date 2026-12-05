"""Tests for /api/v1/health, OpenAPI docs, payload validation, and internal API key auth."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.core.config import get_settings
from tests.fixtures_synthetic import synthetic_rooms


def test_health_endpoint_has_no_external_dependencies(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()

    assert body["status"] == "ok"
    assert body["service"] == "bithach-r13-ai"
    assert "python_version" in body
    assert "timestamp" in body

    caps = body["capabilities"]
    assert caps["lp_room_allocation"]["status"] == "operational"
    assert caps["ga_schedule_optimization"]["status"] == "operational"
    assert caps["rule_based_baselines"]["status"] == "operational"
    assert caps["mlp_utilization_prediction"]["status"] == "operational"
    assert caps["lstm_demand_forecasting"]["status"] in (
        "operational",
        "optional_dependency_missing",
    )


def test_openapi_and_swagger_available(client: TestClient) -> None:
    assert client.get("/openapi.json").status_code == 200
    assert client.get("/docs").status_code == 200


def test_rejects_naive_timestamps_with_structured_error(client: TestClient) -> None:
    payload = {
        "rooms": synthetic_rooms()[:1],
        "requests": [
            {
                "request_id": "req-naive",
                "starts_at": "2026-03-01T08:00:00",  # missing timezone!
                "ends_at": "2026-03-01T10:00:00",
                "headcount": 20,
            }
        ],
    }
    response = client.post("/api/v1/optimization/allocate", json=payload)
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"


def test_rejects_invalid_time_order_and_capacity_bounds(client: TestClient) -> None:
    bad_room = dict(synthetic_rooms()[0])
    bad_room["capacity"] = 50
    bad_room["max_capacity"] = 30  # invalid: max_capacity < capacity

    payload = {
        "rooms": [bad_room],
        "requests": [
            {
                "request_id": "req-order",
                "starts_at": "2026-03-01T10:00:00+01:00",
                "ends_at": "2026-03-01T09:00:00+01:00",
                "headcount": 20,
            }
        ],
    }
    response = client.post("/api/v1/optimization/allocate", json=payload)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_rejects_duplicate_room_and_request_ids(client: TestClient) -> None:
    room = synthetic_rooms()[0]
    payload = {
        "rooms": [room, room],
        "requests": [
            {
                "request_id": "dup-req",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 20,
            }
        ],
    }
    response = client.post("/api/v1/optimization/allocate", json=payload)
    assert response.status_code == 422


def test_optional_internal_service_key_enforcement(monkeypatch, client: TestClient) -> None:
    monkeypatch.setenv("AI_INTERNAL_API_KEY", "test-secret-key-123")
    get_settings.cache_clear()

    payload = {
        "rooms": synthetic_rooms()[:2],
        "requests": [
            {
                "request_id": "req-auth",
                "starts_at": "2026-03-01T08:00:00+01:00",
                "ends_at": "2026-03-01T10:00:00+01:00",
                "headcount": 25,
            }
        ],
    }

    # Missing header -> 401
    res_missing = client.post("/api/v1/optimization/allocate", json=payload)
    assert res_missing.status_code == 401
    assert res_missing.json()["error"]["code"] == "UNAUTHORIZED"

    # Wrong header -> 401
    res_wrong = client.post(
        "/api/v1/optimization/allocate",
        json=payload,
        headers={"X-Internal-Service-Key": "wrong-key"},
    )
    assert res_wrong.status_code == 401

    # Valid header -> 200
    res_ok = client.post(
        "/api/v1/optimization/allocate",
        json=payload,
        headers={"X-Internal-Service-Key": "test-secret-key-123"},
    )
    assert res_ok.status_code == 200
    assert res_ok.json()["status"] == "optimal"

    # Health endpoint remains accessible without key
    assert client.get("/api/v1/health").status_code == 200
