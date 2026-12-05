"""Request and response schemas for room utilization prediction (Baseline + MLP).

Explicitly distinguishes:
- scheduled_occupancy_rate: booked hours / available opening hours (matches R13 analytics.service.ts)
- declared_capacity_utilization: declared booking headcount / nominal room capacity (matches R13 fillRate)
- session_checkin_rate: checked-in past bookings / total past confirmed bookings (session-level only)

Never claims physical people-counting or sensor occupancy.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.api.schemas.common import BookingType, RoomType

UtilizationTarget = Literal[
    "scheduled_occupancy_rate",
    "declared_capacity_utilization",
    "session_checkin_rate",
]

TARGET_DEFINITIONS: dict[str, str] = {
    "scheduled_occupancy_rate": (
        "Confirmed booked room-hours divided by available opening hours (excluding closed weekdays and "
        "maintenance blocks). Measures reserved schedule load, NOT physical presence."
    ),
    "declared_capacity_utilization": (
        "Declared booking headcount divided by nominal room capacity (`bookings.headcount / rooms.capacity`). "
        "Measures planned seat fit based on requester declaration, NOT physically counted attendees."
    ),
    "session_checkin_rate": (
        "Share of past confirmed bookings with a recorded QR or manual check-in in `booking_checkins`. "
        "Measures session confirmation by organizer/manager, NOT headcount attendance."
    ),
}


class UtilizationFeatureRecord(BaseModel):
    """Feature vector for a single room-period observation or prediction target."""

    room_id: str = Field(..., min_length=1, max_length=128)
    room_code: str | None = Field(default=None, max_length=64)
    building_id: str = Field(..., min_length=1, max_length=128)
    room_type: RoomType
    capacity: int = Field(..., gt=0, le=5000)
    equipment_count: int = Field(default=0, ge=0, le=50)
    weekday: int = Field(..., ge=0, le=6, description="PostgreSQL dow: 0=Sunday .. 6=Saturday.")
    hour: int = Field(..., ge=0, le=23, description="Local hour of day (e.g. 8..18).")
    month: int = Field(..., ge=1, le=12)
    booking_type: BookingType = "class"
    declared_headcount: int | None = Field(default=None, gt=0, le=5000)
    is_exam_period: bool = False
    is_open_day: bool = True


class HistoricalUtilizationRecord(UtilizationFeatureRecord):
    """Labeled historical observation for training/evaluating utilization predictors."""

    target_value: float = Field(..., ge=0.0, le=2.0)


class UtilizationPredictRequest(BaseModel):
    """Input payload for POST /api/v1/utilization/predict."""

    target: UtilizationTarget = "scheduled_occupancy_rate"
    historical_records: list[HistoricalUtilizationRecord] = Field(default_factory=list, max_length=50000)
    targets: list[UtilizationFeatureRecord] = Field(..., min_length=1, max_length=500)
    preferred_model: Literal["auto", "baseline", "mlp"] = "auto"
    random_seed: int = Field(default=42, ge=0, le=1_000_000)

    @model_validator(mode="after")
    def _validate_target_bounds(self) -> "UtilizationPredictRequest":
        if self.target in ("scheduled_occupancy_rate", "session_checkin_rate"):
            for idx, rec in enumerate(self.historical_records):
                if rec.target_value > 1.0:
                    raise ValueError(
                        f"historical_records[{idx}].target_value ({rec.target_value}) cannot exceed 1.0 for {self.target}"
                    )
        return self


class UtilizationPredictionItem(BaseModel):
    room_id: str
    room_code: str | None = None
    weekday: int
    hour: int
    month: int
    predicted_value: float = Field(..., ge=0.0)
    underutilized_flag: bool = Field(
        ...,
        description="True when target is scheduled_occupancy_rate and predicted_value < 0.20 (R13 UNDERUTILIZED_THRESHOLD).",
    )
    basis: str


class UtilizationEvaluationComparison(BaseModel):
    evaluated: bool
    train_samples: int
    test_samples: int
    mlp_mae: float | None = None
    mlp_rmse: float | None = None
    mlp_r2: float | None = None
    baseline_mae: float | None = None
    baseline_rmse: float | None = None
    note: str


class UtilizationPredictResponse(BaseModel):
    target: UtilizationTarget
    target_definition: str
    model_used: Literal["mlp_regressor", "rule_based_utilization_baseline", "rule_based_empty_fallback"]
    data_status: Literal["sufficient_for_mlp", "baseline_only", "insufficient_history"]
    historical_records_used: int
    minimum_records_for_mlp: int
    predictions: list[UtilizationPredictionItem]
    evaluation: UtilizationEvaluationComparison
    warnings: list[str] = Field(default_factory=list)
    measurement_disclaimer: str = (
        "Bithach 2.0 does not collect physical headcount sensor telemetry. Predictions strictly reflect "
        "the specified booking/check-in target and must not be interpreted as physical room attendance."
    )
