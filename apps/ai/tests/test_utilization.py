"""Unit and API tests for room utilization prediction (Baseline + MLPRegressor)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.models.utilization.mlp_predictor import MIN_MLP_RECORDS
from tests.fixtures_synthetic import synthetic_utilization_records


def test_utilization_rejects_out_of_range_target_for_occupancy_rate(client: TestClient) -> None:
    bad_record = synthetic_utilization_records(1)[0]
    bad_record["target_value"] = 1.45  # invalid for scheduled_occupancy_rate (> 1.0)

    payload = {
        "target": "scheduled_occupancy_rate",
        "historical_records": [bad_record],
        "targets": [{k: v for k, v in bad_record.items() if k != "target_value"}],
    }
    res = client.post("/api/v1/utilization/predict", json=payload)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"


def test_utilization_empty_history_cold_start_fallback(client: TestClient) -> None:
    sample_target = {k: v for k, v in synthetic_utilization_records(1)[0].items() if k != "target_value"}
    payload = {
        "target": "session_checkin_rate",
        "historical_records": [],
        "targets": [sample_target],
    }
    res = client.post("/api/v1/utilization/predict", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["model_used"] == "rule_based_empty_fallback"
    assert body["data_status"] == "insufficient_history"
    assert body["evaluation"]["evaluated"] is False
    assert "physical" in body["measurement_disclaimer"].lower()
    assert len(body["predictions"]) == 1


def test_utilization_small_history_uses_baseline_and_warns_if_mlp_requested(client: TestClient) -> None:
    hist = synthetic_utilization_records(25)  # < MIN_MLP_RECORDS (60)
    target = {k: v for k, v in hist[0].items() if k != "target_value"}
    payload = {
        "target": "scheduled_occupancy_rate",
        "historical_records": hist,
        "targets": [target],
        "preferred_model": "mlp",
    }

    res = client.post("/api/v1/utilization/predict", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["model_used"] == "rule_based_utilization_baseline"
    assert body["data_status"] == "baseline_only"
    assert body["minimum_records_for_mlp"] == MIN_MLP_RECORDS
    assert body["evaluation"]["evaluated"] is True
    assert body["evaluation"]["baseline_mae"] is not None
    assert body["evaluation"]["mlp_mae"] is None
    assert any("Falling back to RuleBasedUtilizationBaseline" in w for w in body["warnings"])


def test_utilization_trains_mlp_and_compares_against_baseline(client: TestClient) -> None:
    hist = synthetic_utilization_records(90)  # >= MIN_MLP_RECORDS
    targets = [
        {
            "room_id": "room-td-01",
            "room_code": "TD-101",
            "building_id": "bld-sci",
            "room_type": "tutorial_room",
            "capacity": 35,
            "equipment_count": 2,
            "weekday": 1,
            "hour": 8,
            "month": 3,
            "booking_type": "class",
            "declared_headcount": 28,
            "is_exam_period": False,
            "is_open_day": True,
        },
        {
            "room_id": "room-lab-01",
            "room_code": "LAB-201",
            "building_id": "bld-eng",
            "room_type": "teaching_lab",
            "capacity": 30,
            "equipment_count": 3,
            "weekday": 2,
            "hour": 14,
            "month": 3,
            "booking_type": "class",
            "declared_headcount": 15,
            "is_exam_period": False,
            "is_open_day": True,
        },
        {
            "room_id": "room-td-01",
            "room_code": "TD-101",
            "building_id": "bld-sci",
            "room_type": "tutorial_room",
            "capacity": 35,
            "equipment_count": 2,
            "weekday": 5,  # Friday closed
            "hour": 10,
            "month": 3,
            "booking_type": "class",
            "is_open_day": False,
        },
    ]

    payload = {
        "target": "scheduled_occupancy_rate",
        "historical_records": hist,
        "targets": targets,
        "preferred_model": "auto",
        "random_seed": 42,
    }
    res = client.post("/api/v1/utilization/predict", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["model_used"] == "mlp_regressor"
    assert body["data_status"] == "sufficient_for_mlp"
    assert body["evaluation"]["evaluated"] is True
    assert body["evaluation"]["mlp_mae"] is not None
    assert body["evaluation"]["mlp_rmse"] is not None
    assert body["evaluation"]["baseline_mae"] is not None
    assert body["evaluation"]["baseline_rmse"] is not None

    preds = body["predictions"]
    assert len(preds) == 3
    # Busy tutorial room predicts significantly higher than underutilized lab
    assert preds[0]["predicted_value"] > preds[1]["predicted_value"]
    assert preds[1]["underutilized_flag"] is True  # < 0.20 R13 threshold
    # Closed day always predicts 0.0
    assert preds[2]["predicted_value"] == 0.0
    assert preds[2]["basis"] == "closed_day_rule"
