"""Service orchestration for demand forecasting (Baseline + optional LSTM)."""

from __future__ import annotations

from datetime import date, datetime, timedelta

from app.api.schemas.forecasting import (
    DemandForecastRequest,
    DemandForecastResponse,
    ForecastEvaluationSummary,
)
from app.core.logging import get_logger
from app.data.preprocessing.demand_series import build_daily_demand_frame
from app.data.validation.domain_rules import resolve_timezone
from app.models.common.baseline import RuleBasedDemandBaseline
from app.models.forecasting.lstm_forecaster import (
    assess_lstm_readiness,
    train_and_forecast_lstm,
)

logger = get_logger(__name__)

_METRIC_DEFINITIONS: dict[str, str] = {
    "booked_hours": (
        "Total daily confirmed booked room-hours in the requested scope. "
        "Measures scheduled demand volume, NOT physical room attendance."
    ),
    "booking_count": (
        "Total daily count of confirmed bookings in the requested scope. "
        "Measures reservation frequency, NOT physical headcount."
    ),
}


def run_demand_forecast(payload: DemandForecastRequest) -> DemandForecastResponse:
    """Prepare daily booking series, check LSTM eligibility, and generate honest forecasts."""
    daily_df, used_count = build_daily_demand_frame(
        records=payload.historical_bookings,
        target_metric=payload.target_metric,
        policy=payload.calendar_policy,
        building_id=payload.building_id,
        room_type=payload.room_type,
        include_non_confirmed=payload.include_non_confirmed,
    )

    observed_days = int(len(daily_df))
    readiness = assess_lstm_readiness(observed_days)
    warnings: list[str] = []

    if payload.forecast_start_date is not None:
        start_date = payload.forecast_start_date
    elif observed_days > 0:
        last_observed: date = daily_df["date"].iloc[-1]
        start_date = last_observed + timedelta(days=1)
    else:
        tz = resolve_timezone(payload.calendar_policy.timezone)
        start_date = datetime.now(tz).date() + timedelta(days=1)

    # Case 1: No usable historical bookings after filtering
    if used_count == 0:
        warnings.append(
            "No usable historical bookings matched the request filters. Returning zero-demand "
            "cold-start fallback respecting closed weekdays."
        )
        baseline = RuleBasedDemandBaseline(policy=payload.calendar_policy).fit(daily_df)
        forecasts = baseline.predict_horizon(start_date=start_date, horizon_days=payload.horizon_days)
        return DemandForecastResponse(
            target_metric=payload.target_metric,
            target_definition=_METRIC_DEFINITIONS[payload.target_metric],
            model_used="rule_based_empty_fallback",
            data_status="insufficient_history",
            observed_bookings_used=0,
            observed_days=0,
            forecasts=forecasts,
            evaluation=ForecastEvaluationSummary(
                evaluated=False,
                evaluation_samples=0,
                mae=None,
                rmse=None,
                note="No historical bookings available to evaluate.",
            ),
            lstm_readiness=readiness,
            warnings=warnings,
        )

    # Case 2: Optional LSTM requested or auto-selected AND strictly eligible
    want_lstm = payload.preferred_model in ("auto", "lstm")
    if want_lstm and readiness.eligible_for_lstm:
        logger.info("Running optional LSTM demand forecaster on %d observed days", observed_days)
        forecasts, evaluation = train_and_forecast_lstm(
            daily_df=daily_df,
            start_date=start_date,
            horizon_days=payload.horizon_days,
            policy=payload.calendar_policy,
        )
        return DemandForecastResponse(
            target_metric=payload.target_metric,
            target_definition=_METRIC_DEFINITIONS[payload.target_metric],
            model_used="lstm_sequence_model",
            data_status="sufficient_for_ml",
            observed_bookings_used=used_count,
            observed_days=observed_days,
            forecasts=forecasts,
            evaluation=evaluation,
            lstm_readiness=readiness,
            warnings=warnings,
        )

    if payload.preferred_model == "lstm" and not readiness.eligible_for_lstm:
        warnings.append(f"LSTM requested but unavailable/ineligible: {readiness.reason}")

    # Case 3: Deterministic weekday-stratified historical baseline
    baseline = RuleBasedDemandBaseline(policy=payload.calendar_policy).fit(daily_df)
    forecasts = baseline.predict_horizon(start_date=start_date, horizon_days=payload.horizon_days)
    evaluation = RuleBasedDemandBaseline.evaluate_time_split(daily_df, payload.calendar_policy)

    if observed_days < RuleBasedDemandBaseline.MIN_DAYS_FOR_HOLDOUT:
        warnings.append(
            f"Limited history ({observed_days} observed day(s)). Predictions rely on small-sample "
            "weekday averages without holdout validation."
        )

    return DemandForecastResponse(
        target_metric=payload.target_metric,
        target_definition=_METRIC_DEFINITIONS[payload.target_metric],
        model_used="rule_based_weekday_baseline",
        data_status="sufficient_for_ml" if readiness.eligible_for_lstm else "baseline_only",
        observed_bookings_used=used_count,
        observed_days=observed_days,
        forecasts=forecasts,
        evaluation=evaluation,
        lstm_readiness=readiness,
        warnings=warnings,
    )
