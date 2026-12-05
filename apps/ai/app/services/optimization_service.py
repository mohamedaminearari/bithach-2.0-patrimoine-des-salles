"""Service orchestration for LP room allocation and GA batch scheduling."""

from __future__ import annotations

from app.api.schemas.optimization import (
    RoomAllocationRequest,
    RoomAllocationResponse,
    ScheduleOptimizationRequest,
    ScheduleOptimizationResponse,
)
from app.core.config import Settings
from app.models.optimization.ga_scheduler import solve_schedule_ga
from app.models.optimization.lp_allocator import solve_room_allocation_lp


def run_room_allocation(payload: RoomAllocationRequest, settings: Settings) -> RoomAllocationResponse:
    """Enforce server-side solver time caps and run LP room allocation."""
    capped_time = min(payload.options.time_limit_seconds, settings.lp_time_limit_seconds)
    if capped_time != payload.options.time_limit_seconds:
        payload = payload.model_copy(
            update={"options": payload.options.model_copy(update={"time_limit_seconds": capped_time})}
        )
    return solve_room_allocation_lp(payload)


def run_schedule_optimization(
    payload: ScheduleOptimizationRequest,
    settings: Settings,
) -> ScheduleOptimizationResponse:
    """Enforce server-side GA resource caps and run batch schedule optimization."""
    ga = payload.ga_config
    capped_gens = min(ga.generations, settings.ga_max_generations)
    capped_pop = min(ga.population_size, settings.ga_max_population_size)
    capped_time = min(ga.time_limit_seconds, settings.ga_time_limit_seconds)
    capped_elitism = min(ga.elitism_count, capped_pop - 1)
    capped_tourn = min(ga.tournament_size, capped_pop)

    if (
        capped_gens != ga.generations
        or capped_pop != ga.population_size
        or capped_time != ga.time_limit_seconds
        or capped_elitism != ga.elitism_count
        or capped_tourn != ga.tournament_size
    ):
        payload = payload.model_copy(
            update={
                "ga_config": ga.model_copy(
                    update={
                        "generations": capped_gens,
                        "population_size": capped_pop,
                        "time_limit_seconds": capped_time,
                        "elitism_count": capped_elitism,
                        "tournament_size": capped_tourn,
                    }
                )
            }
        )
    return solve_schedule_ga(payload)
