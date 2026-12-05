"""Demand forecasting endpoint (Rule-based baseline + optional PyTorch LSTM)."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.dependencies import verify_internal_api_key
from app.api.schemas.forecasting import DemandForecastRequest, DemandForecastResponse
from app.services.forecasting_service import run_demand_forecast

router = APIRouter(
    prefix="/forecasting",
    tags=["Forecasting"],
    dependencies=[Depends(verify_internal_api_key)],
)


@router.post(
    "/demand",
    response_model=DemandForecastResponse,
    summary="Forecast future daily booking demand (booked hours or booking count)",
)
def forecast_demand(payload: DemandForecastRequest) -> DemandForecastResponse:
    """Forecast daily scheduled booking demand using weekday baseline or optional gated LSTM."""
    return run_demand_forecast(payload)
