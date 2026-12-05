"""Request and response schemas for LP room allocation and GA scheduling optimization."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.api.schemas.common import (
    BookingType,
    CalendarPolicyInput,
    DEFAULT_BOOKING_PRIORITIES,
    ExistingBookingInput,
    RoomBlockInput,
    RoomInput,
    RoomType,
    TimeWindow,
    ensure_utc,
)


class AllocationRequestItem(BaseModel):
    """A single booking demand requiring room assignment for a fixed time window."""

    request_id: str = Field(..., min_length=1, max_length=128)
    title: str | None = Field(default=None, max_length=160)
    starts_at: datetime
    ends_at: datetime
    headcount: int = Field(..., gt=0, le=5000)
    booking_type: BookingType = "class"
    priority: int | None = Field(default=None, ge=1, le=99)
    required_equipment: list[str] = Field(default_factory=list, max_length=50)
    required_room_type: RoomType | None = None
    preferred_room_type: RoomType | None = None
    preferred_building_id: str | None = Field(default=None, max_length=128)
    preferred_room_id: str | None = Field(default=None, max_length=128)
    current_room_id: str | None = Field(
        default=None,
        max_length=128,
        description="Existing assigned room (if relocating or optimizing an existing timetable).",
    )
    department_id: str | None = Field(default=None, max_length=128)
    group_id: str | None = Field(
        default=None,
        max_length=128,
        description="Optional cohort/instructor key; if provided, no two requests sharing group_id may overlap.",
    )
    max_duration_minutes: int | None = Field(default=None, gt=0, le=1440)

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _validate_tz(cls, value: datetime) -> datetime:
        return ensure_utc(value)

    @model_validator(mode="after")
    def _validate_item(self) -> "AllocationRequestItem":
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be strictly after starts_at")
        if self.priority is None:
            self.priority = DEFAULT_BOOKING_PRIORITIES[self.booking_type]
        self.required_equipment = sorted(set(c.strip() for c in self.required_equipment if c.strip()))
        return self

    @property
    def duration_minutes(self) -> float:
        return (self.ends_at - self.starts_at).total_seconds() / 60.0


class SoftObjectiveWeights(BaseModel):
    """Explicit, transparent soft-objective weights (never allowed to override hard constraints)."""

    capacity_waste_weight: float = Field(default=1.0, ge=0.0, le=100.0)
    over_nominal_capacity_penalty: float = Field(default=0.75, ge=0.0, le=100.0)
    room_change_penalty: float = Field(default=1.5, ge=0.0, le=100.0)
    building_mismatch_penalty: float = Field(default=0.8, ge=0.0, le=100.0)
    room_type_mismatch_penalty: float = Field(default=0.6, ge=0.0, le=100.0)
    department_mismatch_penalty: float = Field(default=0.3, ge=0.0, le=100.0)


class OptimizationOptions(BaseModel):
    """Controls how hard and soft constraints behave during LP optimization."""

    strict_nominal_capacity: bool = Field(
        default=False,
        description=(
            "If false (matching Bithach 2.0 bookings.service.ts), headcount <= max_capacity is the hard limit "
            "and headcount > capacity incurs a soft warning/penalty. If true, headcount <= capacity is hard."
        ),
    )
    allow_partial_allocation: bool = Field(
        default=False,
        description=(
            "If false, the LP requires assigning every request (returning infeasible if any cannot be placed). "
            "If true, the LP maximizes priority-weighted assigned requests while reporting unassigned ones."
        ),
    )
    time_limit_seconds: int = Field(default=10, ge=1, le=60)
    weights: SoftObjectiveWeights = Field(default_factory=SoftObjectiveWeights)


class RoomAllocationRequest(BaseModel):
    """Input payload for POST /api/v1/optimization/allocate."""

    rooms: list[RoomInput] = Field(..., min_length=1, max_length=500)
    requests: list[AllocationRequestItem] = Field(..., min_length=1, max_length=300)
    existing_bookings: list[ExistingBookingInput] = Field(default_factory=list, max_length=5000)
    room_blocks: list[RoomBlockInput] = Field(default_factory=list, max_length=2000)
    calendar_policy: CalendarPolicyInput = Field(default_factory=CalendarPolicyInput)
    options: OptimizationOptions = Field(default_factory=OptimizationOptions)

    @model_validator(mode="after")
    def _validate_unique_ids(self) -> "RoomAllocationRequest":
        room_ids = [r.id for r in self.rooms]
        if len(room_ids) != len(set(room_ids)):
            raise ValueError("Duplicate room IDs in rooms list")
        req_ids = [r.request_id for r in self.requests]
        if len(req_ids) != len(set(req_ids)):
            raise ValueError("Duplicate request_id values in requests list")
        return self


class AssignmentExplanation(BaseModel):
    request_id: str
    room_id: str
    room_code: str
    building_id: str
    starts_at: datetime
    ends_at: datetime
    headcount: int
    room_capacity: int
    room_max_capacity: int
    declared_capacity_utilization: float = Field(
        ...,
        description="headcount / room_capacity (declared headcount vs nominal seats; not physical attendance).",
    )
    seat_waste: int = Field(..., ge=0, description="max(0, room_capacity - headcount).")
    over_nominal_capacity: bool
    room_changed: bool
    soft_cost: float
    warnings: list[str] = Field(default_factory=list)


class InfeasibleRequestExplanation(BaseModel):
    request_id: str
    reasons: list[str]
    candidate_room_count: int
    blocked_by_reason_counts: dict[str, int] = Field(default_factory=dict)


class AllocationMetrics(BaseModel):
    total_requests: int
    assigned_count: int
    unassigned_count: int
    total_seat_waste: int
    average_declared_capacity_utilization: float | None
    room_changes_count: int
    over_nominal_count: int
    solve_time_ms: float


class RoomAllocationResponse(BaseModel):
    status: Literal["optimal", "partial_optimal", "infeasible", "time_limit", "error"]
    algorithm: Literal["linear_programming_milp"] = "linear_programming_milp"
    solver_name: str
    feasible: bool
    objective_value: float | None
    assignments: list[AssignmentExplanation] = Field(default_factory=list)
    unassigned: list[InfeasibleRequestExplanation] = Field(default_factory=list)
    metrics: AllocationMetrics
    hard_constraints_verified: list[str]
    unknown_constraints_not_modeled: list[str]
    advisory_notice: str = (
        "Proposal only. The existing Bithach 2.0 Express backend remains responsible for authoritative "
        "validation, RBAC/scope checks, priority arbitration, and PostgreSQL persistence."
    )


# ---------------------------------------------------------------------------
# Genetic Algorithm (GA) — Batch Scheduling Optimization
# ---------------------------------------------------------------------------
class ScheduleSessionItem(BaseModel):
    """A session to schedule across candidate time windows and available rooms."""

    request_id: str = Field(..., min_length=1, max_length=128)
    title: str | None = Field(default=None, max_length=160)
    headcount: int = Field(..., gt=0, le=5000)
    booking_type: BookingType = "class"
    priority: int | None = Field(default=None, ge=1, le=99)
    required_equipment: list[str] = Field(default_factory=list, max_length=50)
    required_room_type: RoomType | None = None
    preferred_room_type: RoomType | None = None
    preferred_building_id: str | None = Field(default=None, max_length=128)
    current_room_id: str | None = Field(default=None, max_length=128)
    department_id: str | None = Field(default=None, max_length=128)
    group_id: str | None = Field(
        default=None,
        max_length=128,
        description="Optional cohort/instructor identifier; prevents assigning two sessions in the same group to overlapping slots.",
    )
    candidate_slots: list[TimeWindow] = Field(
        ...,
        min_length=1,
        max_length=40,
        description="Candidate half-open time slots [starts_at, ends_at) that this session may occupy.",
    )
    preferred_slot_index: int | None = Field(default=None, ge=0)
    max_duration_minutes: int | None = Field(default=None, gt=0, le=1440)

    @model_validator(mode="after")
    def _validate_session(self) -> "ScheduleSessionItem":
        if self.priority is None:
            self.priority = DEFAULT_BOOKING_PRIORITIES[self.booking_type]
        self.required_equipment = sorted(set(c.strip() for c in self.required_equipment if c.strip()))
        if self.preferred_slot_index is not None and self.preferred_slot_index >= len(self.candidate_slots):
            raise ValueError("preferred_slot_index out of range for candidate_slots")
        return self


class GAConfig(BaseModel):
    """Hyperparameters and termination controls for the Genetic Algorithm scheduler."""

    population_size: int = Field(default=40, ge=6, le=200)
    generations: int = Field(default=80, ge=5, le=500)
    crossover_rate: float = Field(default=0.80, ge=0.0, le=1.0)
    mutation_rate: float = Field(default=0.15, ge=0.0, le=1.0)
    elitism_count: int = Field(default=2, ge=1, le=20)
    tournament_size: int = Field(default=3, ge=2, le=10)
    stagnation_limit: int = Field(default=25, ge=5, le=200)
    time_limit_seconds: float = Field(default=8.0, ge=0.5, le=30.0)
    random_seed: int | None = Field(default=42, description="Optional seed for deterministic runs.")
    num_alternatives: int = Field(default=3, ge=1, le=10)
    strict_nominal_capacity: bool = False
    weights: SoftObjectiveWeights = Field(default_factory=SoftObjectiveWeights)

    @model_validator(mode="after")
    def _validate_ga(self) -> "GAConfig":
        if self.elitism_count >= self.population_size:
            raise ValueError("elitism_count must be strictly smaller than population_size")
        if self.tournament_size > self.population_size:
            raise ValueError("tournament_size must be <= population_size")
        return self


class ScheduleOptimizationRequest(BaseModel):
    """Input payload for POST /api/v1/optimization/schedule."""

    rooms: list[RoomInput] = Field(..., min_length=1, max_length=500)
    sessions: list[ScheduleSessionItem] = Field(..., min_length=1, max_length=200)
    existing_bookings: list[ExistingBookingInput] = Field(default_factory=list, max_length=5000)
    room_blocks: list[RoomBlockInput] = Field(default_factory=list, max_length=2000)
    calendar_policy: CalendarPolicyInput = Field(default_factory=CalendarPolicyInput)
    ga_config: GAConfig = Field(default_factory=GAConfig)

    @model_validator(mode="after")
    def _validate_unique(self) -> "ScheduleOptimizationRequest":
        if len({r.id for r in self.rooms}) != len(self.rooms):
            raise ValueError("Duplicate room IDs in rooms list")
        if len({s.request_id for s in self.sessions}) != len(self.sessions):
            raise ValueError("Duplicate request_id values in sessions list")
        return self


class ScheduleAlternativeSolution(BaseModel):
    rank: int
    feasible: bool
    hard_violation_count: int
    fitness_score: float
    soft_cost: float
    assignments: list[AssignmentExplanation]


class GAEvaluationTrace(BaseModel):
    generations_executed: int
    termination_reason: Literal["max_generations", "stagnation", "time_limit", "infeasible_domain"]
    initial_best_soft_cost: float | None
    final_best_soft_cost: float | None
    solve_time_ms: float


class ScheduleOptimizationResponse(BaseModel):
    status: Literal["feasible", "infeasible"]
    algorithm: Literal["genetic_algorithm"] = "genetic_algorithm"
    feasible: bool
    best_solution: ScheduleAlternativeSolution | None
    alternatives: list[ScheduleAlternativeSolution] = Field(default_factory=list)
    unschedulable_sessions: list[InfeasibleRequestExplanation] = Field(default_factory=list)
    trace: GAEvaluationTrace
    hard_constraints_verified: list[str]
    unknown_constraints_not_modeled: list[str]
    advisory_notice: str = (
        "Proposal only. Every candidate schedule returned here must still be validated and persisted "
        "through the existing Bithach 2.0 Express booking engine."
    )
