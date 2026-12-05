"""Unit and API tests for demand forecasting (Baseline + LSTM readiness gate + sequence prep)."""

from __future__ import annotations

from datetime import date

from fastapi.testclient import TestClient

from app.api.schemas.common import CalendarPolicyInput
from app.api.schemas.forecasting import HistoricalBookingRecord
from app.data.preprocessing.demand_series import build_daily_demand_frame
from app.models.forecasting.lstm_forecaster import (
    MIN_LSTM_HISTORY_DAYS,
    build_sequence_dataset,
)
from tests.fixtures_synthetic import synthetic_historical_bookings


def test_forecasting_cold_start_empty_history_fallback(client: TestClient) -> None:
    payload = {
        "historical_bookings": [],
        "horizon_days": 7,
        "forecast_start_date": "2026-03-01",
        "target_metric": "booked_hours",
    }
    res = client.post("/api/v1/forecasting/demand", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["model_used"] == "rule_based_empty_fallback"
    assert body["data_status"] == "insufficient_history"
    assert body["observed_bookings_used"] == 0
    assert len(body["forecasts"]) == 7
    assert body["evaluation"]["evaluated"] is False
    assert body["lstm_readiness"]["eligible_for_lstm"] is False
    assert body["lstm_readiness"]["minimum_days_required"] == MIN_LSTM_HISTORY_DAYS

    # Friday (2026-03-06 -> weekday 5) must be marked closed with 0.0
    fridays = [f for f in body["forecasts"] if f["weekday"] == 5]
    assert len(fridays) == 1
    assert fridays[0]["is_open_day"] is False
    assert fridays[0]["predicted_value"] == 0.0


def test_forecasting_baseline_with_synthetic_history_and_holdout_metrics(client: TestClient) -> None:
    bookings = synthetic_historical_bookings(num_days=28, start=date(2026, 1, 4))
    payload = {
        "historical_bookings": bookings,
        "horizon_days": 14,
        "target_metric": "booked_hours",
        "preferred_model": "auto",
        "building_id": "bld-sci",
    }

    res = client.post("/api/v1/forecasting/demand", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["model_used"] == "rule_based_weekday_baseline"
    assert body["data_status"] == "baseline_only"
    assert body["observed_days"] >= 27
    # Cancelled booking from fixture must be excluded by default
    assert body["observed_bookings_used"] == len(bookings) - 1
    assert len(body["forecasts"]) == 14
    assert body["evaluation"]["evaluated"] is True
    assert body["evaluation"]["mae"] is not None
    assert body["evaluation"]["rmse"] is not None

    for point in body["forecasts"]:
        if point["weekday"] == 5:
            assert point["is_open_day"] is False
            assert point["predicted_value"] == 0.0
            assert point["basis"] == "closed_weekday_rule"
        else:
            assert point["is_open_day"] is True
            assert point["predicted_value"] > 0.0
            assert point["lower_bound"] <= point["predicted_value"] <= point["upper_bound"]


def test_forecasting_explicit_lstm_request_falls_back_honestly_when_ineligible(client: TestClient) -> None:
    bookings = synthetic_historical_bookings(num_days=21, start=date(2026, 1, 4))
    payload = {
        "historical_bookings": bookings,
        "horizon_days": 7,
        "target_metric": "booking_count",
        "preferred_model": "lstm",
    }

    res = client.post("/api/v1/forecasting/demand", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["model_used"] == "rule_based_weekday_baseline"
    assert body["lstm_readiness"]["eligible_for_lstm"] is False
    assert any("LSTM requested but unavailable/ineligible" in w for w in body["warnings"])


def test_lstm_sequence_dataset_preparation_pure_numpy() -> None:
    raw = synthetic_historical_bookings(num_days=25, start=date(2026, 1, 4))
    records = [HistoricalBookingRecord(**r) for r in raw]
    policy = CalendarPolicyInput()

    daily_df, used = build_daily_demand_frame(
        records=records,
        target_metric="booked_hours",
        policy=policy,
    )
    assert used > 0
    seq_len = 7
    prepared = build_sequence_dataset(daily_df, sequence_length=seq_len)

    assert prepared.X.shape == (len(daily_df) - seq_len, seq_len, 6)
    assert prepared.y.shape == (len(daily_df) - seq_len,)
    assert prepared.scale_max > 0.0
    assert float(prepared.y.min()) >= 0.0
    assert float(prepared.y.max()) <= 1.0001
