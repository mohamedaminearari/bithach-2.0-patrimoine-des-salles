"""Daily booking demand aggregation pipeline for baseline and LSTM forecasting."""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

from app.api.schemas.common import CalendarPolicyInput
from app.api.schemas.forecasting import HistoricalBookingRecord
from app.data.preprocessing.time_features import extract_calendar_features, to_local_date


def build_daily_demand_frame(
    records: list[HistoricalBookingRecord],
    target_metric: str,
    policy: CalendarPolicyInput,
    building_id: str | None = None,
    room_type: str | None = None,
    include_non_confirmed: bool = False,
) -> tuple[pd.DataFrame, int]:
    """Aggregate raw historical booking records into a continuous daily time-series DataFrame.

    Returns `(daily_df, used_booking_count)` where `daily_df` has one row per calendar day
    from the earliest to the latest observed local date, with zero-filled gaps and calendar features.
    """
    filtered: list[HistoricalBookingRecord] = []
    for rec in records:
        if not include_non_confirmed and rec.status != "confirmed":
            continue
        if building_id is not None and rec.building_id != building_id:
            continue
        if room_type is not None and rec.room_type != room_type:
            continue
        filtered.append(rec)

    if not filtered:
        empty = pd.DataFrame(
            columns=[
                "date",
                "target",
                "booking_count",
                "booked_hours",
                "weekday",
                "month",
                "is_open_day",
                "semester_phase",
                "dow_sin",
                "dow_cos",
                "doy_sin",
                "doy_cos",
            ]
        )
        return empty, 0

    daily_counts: dict[date, int] = {}
    daily_hours: dict[date, float] = {}

    for rec in filtered:
        local_day = to_local_date(rec.starts_at, policy.timezone)
        duration_hours = (rec.ends_at - rec.starts_at).total_seconds() / 3600.0
        daily_counts[local_day] = daily_counts.get(local_day, 0) + 1
        daily_hours[local_day] = daily_hours.get(local_day, 0.0) + duration_hours

    min_day = min(daily_counts.keys())
    max_day = max(daily_counts.keys())
    total_days = (max_day - min_day).days + 1

    rows: list[dict[str, object]] = []
    for offset in range(total_days):
        current_day = min_day + timedelta(days=offset)
        cal = extract_calendar_features(current_day, policy)
        count_val = daily_counts.get(current_day, 0)
        hours_val = daily_hours.get(current_day, 0.0)
        target_val = float(count_val) if target_metric == "booking_count" else float(hours_val)
        rows.append(
            {
                "date": current_day,
                "target": target_val,
                "booking_count": count_val,
                "booked_hours": round(hours_val, 4),
                **cal,
            }
        )

    return pd.DataFrame(rows), len(filtered)
