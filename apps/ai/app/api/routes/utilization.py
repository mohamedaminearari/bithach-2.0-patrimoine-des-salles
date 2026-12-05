"""Room utilization prediction endpoint (Rule-based baseline + MLPRegressor)."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.dependencies import verify_internal_api_key
from app.api.schemas.utilization import UtilizationPredictRequest, UtilizationPredictResponse
from app.services.utilization_service import run_utilization_prediction

router = APIRouter(
    prefix="/utilization",
    tags=["Utilization"],
    dependencies=[Depends(verify_internal_api_key)],
)


@router.post(
    "/predict",
    response_model=UtilizationPredictResponse,
    summary="Predict room scheduled occupancy, declared capacity utilization, or session check-in rate",
)
def predict_utilization(payload: UtilizationPredictRequest) -> UtilizationPredictResponse:
    """Predict explicit booking/check-in utilization metrics using MLPRegressor or deterministic baseline."""
    return run_utilization_prediction(payload)
