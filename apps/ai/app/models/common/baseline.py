"""Rule-based and historical-statistics baselines for demand forecasting and utilization.

Purpose:
- Provide transparent, deterministic predictions when historical data is insufficient for ML.
- Serve as an honest benchmark against which LSTM and MLP models must be evaluated.
- Never use unexplained weights or opaque score blending.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta

import numpy as np
import pandas as pd

from app.api.schemas.common import CalendarPolicyInput
from app.api.schemas.forecasting import DailyDemandForecastPoint, ForecastEvaluationSummary
from app.api.schemas.utilization import (
    HistoricalUtilizationRecord,
    UtilizationFeatureRecord,
    UtilizationTarget,
)
from app.data.preprocessing.time_features import extract_calendar_features
from app.evaluation.metrics import compute_mae, compute_rmse


class RuleBasedDemandBaseline:
    """Weekday-stratified empirical mean forecaster respecting university closed days."""

    MIN_DAYS_FOR_HOLDOUT = 14

    def __init__(self, policy: CalendarPolicyInput) -> None:
        self.policy = policy
        self._weekday_mean: dict[int, float] = {}
        self._weekday_std: dict[int, float] = {}
        self._weekday_counts: dict[int, int] = {}
        self._global_open_mean: float = 0.0
        self._global_open_std: float = 0.0
        self._fitted: bool = False

    def fit(self, daily_df: pd.DataFrame) -> "RuleBasedDemandBaseline":
        self._weekday_mean.clear()
        self._weekday_std.clear()
        self._weekday_counts.clear()
        self._global_open_mean = 0.0
        self._global_open_std = 0.0
        self._fitted = True

        if daily_df.empty:
            return self

        open_rows = daily_df[daily_df["is_open_day"] == True]  # noqa: E712
        if not open_rows.empty:
            self._global_open_mean = float(open_rows["target"].mean())
            self._global_open_std = float(open_rows["target"].std(ddof=0)) if len(open_rows) > 1 else 0.0

        for dow, grp in daily_df.groupby("weekday"):
            dow_int = int(dow)
            vals = grp["target"].to_numpy(dtype=float)
            self._weekday_mean[dow_int] = float(np.mean(vals))
            self._weekday_std[dow_int] = float(np.std(vals, ddof=0)) if len(vals) > 1 else 0.0
            self._weekday_counts[dow_int] = int(len(vals))
        return self

    def predict_day(self, target_date: date) -> DailyDemandForecastPoint:
        if not self._fitted:
            raise RuntimeError("RuleBasedDemandBaseline must be fitted before calling predict_day().")

        cal = extract_calendar_features(target_date, self.policy)
        dow = int(cal["weekday"])
        is_open = bool(cal["is_open_day"])

        if not is_open:
            return DailyDemandForecastPoint(
                date=target_date,
                weekday=dow,
                is_open_day=False,
                predicted_value=0.0,
                lower_bound=0.0,
                upper_bound=0.0,
                basis="closed_weekday_rule",
            )

        if dow in self._weekday_mean and self._weekday_counts.get(dow, 0) >= 1:
            mean_val = self._weekday_mean[dow]
            std_val = self._weekday_std[dow]
            basis = f"historical_weekday_mean (n={self._weekday_counts[dow]})"
        elif self._global_open_mean > 0.0:
            mean_val = self._global_open_mean
            std_val = self._global_open_std
            basis = "historical_open_day_global_mean"
        else:
            return DailyDemandForecastPoint(
                date=target_date,
                weekday=dow,
                is_open_day=True,
                predicted_value=0.0,
                lower_bound=0.0,
                upper_bound=0.0,
                basis="no_historical_data_fallback",
            )

        margin = max(std_val, mean_val * 0.10) if mean_val > 0 else 0.0
        return DailyDemandForecastPoint(
            date=target_date,
            weekday=dow,
            is_open_day=True,
            predicted_value=round(max(0.0, mean_val), 3),
            lower_bound=round(max(0.0, mean_val - margin), 3),
            upper_bound=round(max(0.0, mean_val + margin), 3),
            basis=basis,
        )

    def predict_horizon(self, start_date: date, horizon_days: int) -> list[DailyDemandForecastPoint]:
        return [self.predict_day(start_date + timedelta(days=offset)) for offset in range(horizon_days)]

    @classmethod
    def evaluate_time_split(
        cls,
        daily_df: pd.DataFrame,
        policy: CalendarPolicyInput,
    ) -> ForecastEvaluationSummary:
        """Chronological 80/20 backtest (no lookahead leakage) when enough days exist."""
        n = len(daily_df)
        if n < cls.MIN_DAYS_FOR_HOLDOUT:
            return ForecastEvaluationSummary(
                evaluated=False,
                evaluation_samples=0,
                mae=None,
                rmse=None,
                note=(
                    f"Only {n} observed calendar day(s); at least {cls.MIN_DAYS_FOR_HOLDOUT} days are "
                    "required for a chronological holdout evaluation."
                ),
            )

        split_idx = max(7, int(n * 0.8))
        train_df = daily_df.iloc[:split_idx]
        test_df = daily_df.iloc[split_idx:]
        if test_df.empty:
            return ForecastEvaluationSummary(
                evaluated=False,
                evaluation_samples=0,
                mae=None,
                rmse=None,
                note="Holdout split was empty.",
            )

        model = cls(policy=policy).fit(train_df)
        preds = np.array([model.predict_day(d).predicted_value for d in test_df["date"]], dtype=float)
        actuals = test_df["target"].to_numpy(dtype=float)

        return ForecastEvaluationSummary(
            evaluated=True,
            evaluation_samples=len(test_df),
            mae=round(compute_mae(actuals, preds), 4),
            rmse=round(compute_rmse(actuals, preds), 4),
            note=f"Chronological holdout on final {len(test_df)} of {n} observed day(s) (train={len(train_df)}).",
        )


class RuleBasedUtilizationBaseline:
    """Hierarchical empirical-average baseline for room utilization targets.

    Falls back smoothly from most-specific `(room_id, weekday, hour)` to global mean,
    requiring at least `min_bucket_samples` observations before trusting a bucket.
    """

    def __init__(self, target: UtilizationTarget, min_bucket_samples: int = 2) -> None:
        self.target = target
        self.min_bucket_samples = min_bucket_samples
        self._room_dow_hour: dict[tuple[str, int, int], list[float]] = defaultdict(list)
        self._room_dow: dict[tuple[str, int], list[float]] = defaultdict(list)
        self._type_dow_hour: dict[tuple[str, int, int], list[float]] = defaultdict(list)
        self._type_dow: dict[tuple[str, int], list[float]] = defaultdict(list)
        self._type_only: dict[str, list[float]] = defaultdict(list)
        self._global_vals: list[float] = []

    def fit(self, records: list[HistoricalUtilizationRecord]) -> "RuleBasedUtilizationBaseline":
        self._room_dow_hour.clear()
        self._room_dow.clear()
        self._type_dow_hour.clear()
        self._type_dow.clear()
        self._type_only.clear()
        self._global_vals.clear()

        for rec in records:
            v = float(rec.target_value)
            self._room_dow_hour[(rec.room_id, rec.weekday, rec.hour)].append(v)
            self._room_dow[(rec.room_id, rec.weekday)].append(v)
            self._type_dow_hour[(rec.room_type, rec.weekday, rec.hour)].append(v)
            self._type_dow[(rec.room_type, rec.weekday)].append(v)
            self._type_only[rec.room_type].append(v)
            self._global_vals.append(v)
        return self

    def predict_one(self, rec: UtilizationFeatureRecord) -> tuple[float, str]:
        if not rec.is_open_day and self.target == "scheduled_occupancy_rate":
            return 0.0, "closed_day_rule"

        if not self._global_vals:
            if (
                self.target == "declared_capacity_utilization"
                and rec.declared_headcount is not None
                and rec.capacity > 0
            ):
                ratio = min(2.0, float(rec.declared_headcount) / float(rec.capacity))
                return round(ratio, 4), "deterministic_declared_headcount_ratio"
            return 0.0, "no_historical_data_fallback"

        lookups: list[tuple[list[float] | None, str]] = [
            (self._room_dow_hour.get((rec.room_id, rec.weekday, rec.hour)), "room_weekday_hour_mean"),
            (self._room_dow.get((rec.room_id, rec.weekday)), "room_weekday_mean"),
            (self._type_dow_hour.get((rec.room_type, rec.weekday, rec.hour)), "room_type_weekday_hour_mean"),
            (self._type_dow.get((rec.room_type, rec.weekday)), "room_type_weekday_mean"),
            (self._type_only.get(rec.room_type), "room_type_mean"),
        ]
        for bucket, label in lookups:
            if bucket and len(bucket) >= self.min_bucket_samples:
                return round(self._clip(float(np.mean(bucket))), 4), f"{label} (n={len(bucket)})"

        return round(self._clip(float(np.mean(self._global_vals))), 4), f"global_historical_mean (n={len(self._global_vals)})"

    def predict_batch(self, records: list[UtilizationFeatureRecord]) -> np.ndarray:
        return np.array([self.predict_one(r)[0] for r in records], dtype=float)

    def _clip(self, value: float) -> float:
        upper = 2.0 if self.target == "declared_capacity_utilization" else 1.0
        return max(0.0, min(upper, value))
