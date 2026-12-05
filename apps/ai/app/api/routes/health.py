"""Health check endpoint (zero external service dependencies)."""

from __future__ import annotations

import sys
from datetime import datetime, timezone

from fastapi import APIRouter, Depends

from app.api.dependencies import get_app_settings
from app.api.schemas.health import ComponentCapability, HealthResponse
from app.core.config import Settings
from app.models.forecasting.lstm_forecaster import MIN_LSTM_HISTORY_DAYS, TORCH_AVAILABLE
from app.models.utilization.mlp_predictor import MIN_MLP_RECORDS

router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse, summary="AI service liveness and capability report")
def get_health(settings: Settings = Depends(get_app_settings)) -> HealthResponse:
    """Return service status and honest readiness for every algorithm without external dependencies."""
    lstm_capability = (
        ComponentCapability(
            status="operational",
            detail=(
                f"PyTorch is installed. LSTM activates automatically when >= {MIN_LSTM_HISTORY_DAYS} "
                "daily booking observations are provided."
            ),
        )
        if TORCH_AVAILABLE
        else ComponentCapability(
            status="optional_dependency_missing",
            detail=(
                "Optional PyTorch dependency is not installed (see requirements-lstm.txt). "
                "Forecasting operates using RuleBasedDemandBaseline."
            ),
        )
    )

    return HealthResponse(
        status="ok",
        service=settings.service_name,
        version=settings.service_version,
        environment=settings.ai_env,
        python_version=f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        timestamp=datetime.now(timezone.utc),
        capabilities={
            "lp_room_allocation": ComponentCapability(
                status="operational",
                detail="PuLP CBC MILP solver ready for hard-constrained room allocation.",
            ),
            "ga_schedule_optimization": ComponentCapability(
                status="operational",
                detail="Lexicographic Genetic Algorithm ready for multi-session scheduling and alternatives.",
            ),
            "rule_based_baselines": ComponentCapability(
                status="operational",
                detail="Deterministic weekday demand and room utilization baselines ready for cold start.",
            ),
            "mlp_utilization_prediction": ComponentCapability(
                status="operational",
                detail=(
                    f"scikit-learn MLPRegressor ready; activates when >= {MIN_MLP_RECORDS} labeled "
                    "historical records are supplied and compares against baseline."
                ),
            ),
            "lstm_demand_forecasting": lstm_capability,
        },
    )
