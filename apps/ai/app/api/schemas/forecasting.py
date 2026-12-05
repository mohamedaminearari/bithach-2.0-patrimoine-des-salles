"""Request and response schemas for demand forecasting (Baseline + optional LSTM)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.api.schemas.common import BookingStatus, BookingType, CalendarPolicyInput, ensure_utc


class HistoricalBookingRecord(BaseModel):
    """Historical booking observation exported from Bithach 2.0 `bookings` table."""

    starts_at: datetime
    ends_at: datetime
    room_id: str | None = Field(default=None, max_length=128)
    building_id: str | None = Field(default=None, max_length=128)
    room_type: str | None = Field(default=None, max_length=64)
    booking_type: BookingType = "class"
    status: BookingStatus = "confirmed"
    headcount: int | None = Field(default=None, gt=0)

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _validate_tz(cls, value: datetime) -> datetime:
        return ensure_utc(value)

    @model_validator(mode="after")
    def _validate_interval(self) -> "HistoricalBookingRecord":
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be strictly after starts_at")
        return self


class DemandForecastRequest(BaseModel):
    """Input payload for POST /api/v1/forecasting/demand."""

    historical_bookings: list[HistoricalBookingRecord] = Field(default_factory=list, max_length=50000)
    horizon_days: int = Field(default=14, ge=1, le=90)
    forecast_start_date: date | None = Field(
        default=None,
        description="First local calendar date to forecast (defaults to the day after the latest historical booking).",
    )
    target_metric: Literal["booking_count", "booked_hours"] = "booked_hours"
    preferred_model: Literal["auto", "baseline", "lstm"] = "auto"
    building_id: str | None = Field(default=None, max_length=128)
    room_type: str | None = Field(default=None, max_length=64)
    include_non_confirmed: bool = Field(
        default=False,
        description="If false (default), only confirmed bookings are counted, matching Bithach 2.0 analytics.",
    )
    calendar_policy: CalendarPolicyInput = Field(default_factory=CalendarPolicyInput)


class DailyDemandForecastPoint(BaseModel):
    date: date
    weekday: int = Field(..., ge=0, le=6, description="PostgreSQL dow convention: 0=Sunday .. 6=Saturday.")
    is_open_day: bool
    predicted_value: float = Field(..., ge=0.0)
    lower_bound: float = Field(..., ge=0.0)
    upper_bound: float = Field(..., ge=0.0)
    basis: str


class ForecastEvaluationSummary(BaseModel):
    evaluated: bool
    evaluation_samples: int
    mae: float | None = None
    rmse: float | None = None
    note: str


class LSTMReadinessReport(BaseModel):
    torch_installed: bool
    observed_days: int
    minimum_days_required: int
    eligible_for_lstm: bool
    reason: str


class DemandForecastResponse(BaseModel):
    target_metric: Literal["booking_count", "booked_hours"]
    target_definition: str
    model_used: Literal["rule_based_weekday_baseline", "rule_based_empty_fallback", "lstm_sequence_model"]
    data_status: Literal["sufficient_for_ml", "baseline_only", "insufficient_history"]
    observed_bookings_used: int
    observed_days: int
    forecasts: list[DailyDemandForecastPoint]
    evaluation: ForecastEvaluationSummary
    lstm_readiness: LSTMReadinessReport
    warnings: list[str] = Field(default_factory=list)
