"""Calendar and cyclical time feature engineering for forecasting and utilization models."""

from __future__ import annotations

import math
from datetime import date, datetime

import numpy as np
import pandas as pd

from app.api.schemas.common import CalendarPolicyInput
from app.api.schemas.utilization import UtilizationFeatureRecord
from app.data.validation.domain_rules import python_weekday_to_pg_dow, resolve_timezone


def extract_calendar_features(target_date: date, policy: CalendarPolicyInput) -> dict[str, float | int | bool]:
    """Extract deterministic calendar & cyclical features for a local calendar date."""
    pg_dow = python_weekday_to_pg_dow(target_date.weekday())
    day_of_year = target_date.timetuple().tm_yday
    is_open_day = pg_dow not in policy.closed_weekdays

    # Rough Algerian university semester indicator (S1: Sep-Jan, S2: Feb-Jun, Summer: Jul-Aug)
    month = target_date.month
    if month in (9, 10, 11, 12, 1):
        semester_phase = 1
    elif month in (2, 3, 4, 5, 6):
        semester_phase = 2
    else:
        semester_phase = 0

    return {
        "weekday": pg_dow,
        "month": month,
        "day_of_month": target_date.day,
        "is_open_day": is_open_day,
        "semester_phase": semester_phase,
        "dow_sin": math.sin(2.0 * math.pi * pg_dow / 7.0),
        "dow_cos": math.cos(2.0 * math.pi * pg_dow / 7.0),
        "doy_sin": math.sin(2.0 * math.pi * day_of_year / 365.25),
        "doy_cos": math.cos(2.0 * math.pi * day_of_year / 365.25),
    }


def utilization_records_to_dataframe(records: list[UtilizationFeatureRecord]) -> pd.DataFrame:
    """Convert validated utilization feature records into a clean pandas DataFrame.

    Separates preprocessing from training and inference.
    """
    rows: list[dict[str, object]] = []
    for rec in records:
        headcount_ratio = (
            float(rec.declared_headcount) / float(rec.capacity)
            if rec.declared_headcount is not None and rec.capacity > 0
            else -1.0
        )
        rows.append(
            {
                "room_id": rec.room_id,
                "building_id": rec.building_id,
                "room_type": rec.room_type,
                "booking_type": rec.booking_type,
                "capacity": float(rec.capacity),
                "log_capacity": float(np.log1p(rec.capacity)),
                "equipment_count": float(rec.equipment_count),
                "weekday": int(rec.weekday),
                "hour": int(rec.hour),
                "month": int(rec.month),
                "dow_sin": math.sin(2.0 * math.pi * rec.weekday / 7.0),
                "dow_cos": math.cos(2.0 * math.pi * rec.weekday / 7.0),
                "hour_sin": math.sin(2.0 * math.pi * rec.hour / 24.0),
                "hour_cos": math.cos(2.0 * math.pi * rec.hour / 24.0),
                "month_sin": math.sin(2.0 * math.pi * (rec.month - 1) / 12.0),
                "month_cos": math.cos(2.0 * math.pi * (rec.month - 1) / 12.0),
                "declared_headcount_ratio": headcount_ratio,
                "has_declared_headcount": 1.0 if rec.declared_headcount is not None else 0.0,
                "is_exam_period": 1.0 if rec.is_exam_period else 0.0,
                "is_open_day": 1.0 if rec.is_open_day else 0.0,
            }
        )
    return pd.DataFrame(rows)


def to_local_date(dt: datetime, tz_name: str) -> date:
    return dt.astimezone(resolve_timezone(tz_name)).date()
