"""Optimization endpoints for LP room allocation and GA batch scheduling."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.dependencies import get_app_settings, verify_internal_api_key
from app.api.schemas.optimization import (
    RoomAllocationRequest,
    RoomAllocationResponse,
    ScheduleOptimizationRequest,
    ScheduleOptimizationResponse,
)
from app.core.config import Settings
from app.services.optimization_service import run_room_allocation, run_schedule_optimization

router = APIRouter(
    prefix="/optimization",
    tags=["Optimization"],
    dependencies=[Depends(verify_internal_api_key)],
)


@router.post(
    "/allocate",
    response_model=RoomAllocationResponse,
    summary="Optimize room allocation using Linear Programming (MILP)",
)
def allocate_rooms(
    payload: RoomAllocationRequest,
    settings: Settings = Depends(get_app_settings),
) -> RoomAllocationResponse:
    """Assign fixed-time booking requests to rooms using PuLP CBC MILP with hard/soft constraint separation."""
    return run_room_allocation(payload, settings)


@router.post(
    "/schedule",
    response_model=ScheduleOptimizationResponse,
    summary="Generate feasible schedules and alternatives using a Genetic Algorithm",
)
def optimize_schedule(
    payload: ScheduleOptimizationRequest,
    settings: Settings = Depends(get_app_settings),
) -> ScheduleOptimizationResponse:
    """Search feasible room+slot assignments for multi-session batches using a constraint-aware GA."""
    return run_schedule_optimization(payload, settings)
