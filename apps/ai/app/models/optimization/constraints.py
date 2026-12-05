"""Shared hard-constraint checker and soft-objective scorer for LP and GA optimizers.

Hard constraints are strictly separated from soft preferences and are verified against
Bithach 2.0's PostgreSQL schema and Express booking rules.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import datetime

from app.api.schemas.common import CalendarPolicyInput, RoomInput
from app.api.schemas.optimization import (
    AssignmentExplanation,
    SoftObjectiveWeights,
)
from app.data.loaders.payload_loader import IndexedFacilitySnapshot
from app.data.validation.domain_rules import check_opening_hours, intervals_overlap

HARD_CONSTRAINTS_VERIFIED: list[str] = [
    "room.status == 'available' (rooms in maintenance or inactive are excluded)",
    "headcount <= room.max_capacity (or room.capacity when strict_nominal_capacity=true)",
    "all required_equipment codes are present in room.equipment",
    "sports_facility isolation (sports facilities are matched only with sports_facility requests, matching R13 bookings.alternatives.ts)",
    "required_room_type match when explicitly requested",
    "no overlap with active room_blocks (released_at IS NULL) under half-open [starts_at, ends_at)",
    "no overlap with existing blocking bookings (status in confirmed, pending_arbitration)",
    "no two proposed assignments overlap in the same room",
    "no two proposed assignments with the same non-null group_id overlap in time",
    "opening hours and closed weekdays enforced when calendar_policy.enforce_opening_hours=true",
    "duration <= max_duration_minutes when specified on a request",
]


@dataclass(frozen=True)
class RequestSpec:
    """Normalized request view shared by LP allocation and GA scheduling."""

    request_id: str
    starts_at: datetime
    ends_at: datetime
    headcount: int
    priority: int
    required_equipment: tuple[str, ...]
    required_room_type: str | None
    preferred_room_type: str | None
    preferred_building_id: str | None
    preferred_room_id: str | None
    current_room_id: str | None
    department_id: str | None
    group_id: str | None
    max_duration_minutes: int | None
    slot_preference_penalty: float = 0.0


@dataclass(frozen=True)
class EligibilityCheck:
    eligible: bool
    rejection_reasons: tuple[str, ...]


def evaluate_room_eligibility(
    req: RequestSpec,
    room: RoomInput,
    snapshot: IndexedFacilitySnapshot,
    policy: CalendarPolicyInput,
    strict_nominal_capacity: bool = False,
) -> EligibilityCheck:
    """Evaluate all single-(request, room) hard constraints.

    Returns `(eligible, rejection_reasons)`. A pair is eligible iff `rejection_reasons` is empty.
    """
    reasons: list[str] = []

    if req.max_duration_minutes is not None:
        duration_min = (req.ends_at - req.starts_at).total_seconds() / 60.0
        if duration_min > req.max_duration_minutes:
            reasons.append("DURATION_EXCEEDED")

    if policy.enforce_opening_hours:
        ok_hours, hours_reason = check_opening_hours(req.starts_at, req.ends_at, policy)
        if not ok_hours and hours_reason:
            reasons.append(hours_reason)

    if room.status != "available":
        reasons.append(f"ROOM_{room.status.upper()}")

    effective_max = room.capacity if strict_nominal_capacity else (room.max_capacity or room.capacity)
    if req.headcount > effective_max:
        reasons.append("CAPACITY_EXCEEDED")

    room_equipment_set = set(room.equipment)
    if any(code not in room_equipment_set for code in req.required_equipment):
        reasons.append("EQUIPMENT_MISSING")

    # Verified rule in apps/api/src/modules/bookings/bookings.alternatives.ts:
    # sports_facility is isolated from non-sports bookings.
    wants_sports = req.required_room_type == "sports_facility" or req.preferred_room_type == "sports_facility"
    if room.type == "sports_facility" and not wants_sports:
        reasons.append("SPORTS_FACILITY_RESTRICTED")
    elif req.required_room_type is not None and room.type != req.required_room_type:
        reasons.append("ROOM_TYPE_MISMATCH")

    for block in snapshot.active_blocks_by_room.get(room.id, ()):
        if intervals_overlap(req.starts_at, req.ends_at, block.starts_at, block.ends_at):
            reasons.append("ROOM_BLOCKED")
            break

    for existing in snapshot.blocking_bookings_by_room.get(room.id, ()):
        if intervals_overlap(req.starts_at, req.ends_at, existing.starts_at, existing.ends_at):
            reasons.append("BOOKING_CONFLICT")
            break

    return EligibilityCheck(eligible=len(reasons) == 0, rejection_reasons=tuple(reasons))


def compute_soft_cost(
    req: RequestSpec,
    room: RoomInput,
    weights: SoftObjectiveWeights,
) -> tuple[float, list[str]]:
    """Compute a transparent, non-negative soft cost for an already hard-eligible (request, room) pair.

    Lower cost is better. Never overrides hard constraints.
    """
    cost = 0.0
    warnings: list[str] = []

    # 1. Capacity matching: penalize unused seats relative to nominal capacity
    seat_waste = max(0, room.capacity - req.headcount)
    waste_ratio = seat_waste / float(max(room.capacity, 1))
    cost += weights.capacity_waste_weight * waste_ratio

    # 2. Over-nominal capacity warning/penalty (when headcount in (capacity, max_capacity])
    if req.headcount > room.capacity:
        overflow_ratio = (req.headcount - room.capacity) / float(max(room.capacity, 1))
        cost += weights.over_nominal_capacity_penalty * (1.0 + overflow_ratio)
        warnings.append("OVER_NOMINAL_CAPACITY")

    # 3. Unnecessary room change penalty (relocation stability)
    if req.current_room_id is not None and room.id != req.current_room_id:
        cost += weights.room_change_penalty

    # 4. Preferred building mismatch
    if req.preferred_building_id is not None and room.building_id != req.preferred_building_id:
        cost += weights.building_mismatch_penalty

    # 5. Preferred room type mismatch
    if req.preferred_room_type is not None and room.type != req.preferred_room_type:
        cost += weights.room_type_mismatch_penalty

    # 6. Department affinity (soft only; R13 does not enforce hard department exclusivity)
    if (
        req.department_id is not None
        and room.department_id is not None
        and room.department_id != req.department_id
    ):
        cost += weights.department_mismatch_penalty

    # 7. Slot preference penalty (used by GA when moving away from preferred_slot_index)
    cost += req.slot_preference_penalty

    # 8. Small tie-breaker preference for exact preferred_room_id (keeps cost >= 0)
    if req.preferred_room_id is not None and room.id != req.preferred_room_id:
        cost += 0.15

    return round(cost, 6), warnings


def build_assignment_explanation(
    req: RequestSpec,
    room: RoomInput,
    soft_cost: float,
    warnings: list[str],
) -> AssignmentExplanation:
    """Create a structured assignment result with capacity utilization and warning metadata."""
    declared_util = round(req.headcount / float(room.capacity), 4)
    return AssignmentExplanation(
        request_id=req.request_id,
        room_id=room.id,
        room_code=room.code,
        building_id=room.building_id,
        starts_at=req.starts_at,
        ends_at=req.ends_at,
        headcount=req.headcount,
        room_capacity=room.capacity,
        room_max_capacity=room.max_capacity or room.capacity,
        declared_capacity_utilization=declared_util,
        seat_waste=max(0, room.capacity - req.headcount),
        over_nominal_capacity=req.headcount > room.capacity,
        room_changed=req.current_room_id is not None and room.id != req.current_room_id,
        soft_cost=round(soft_cost, 6),
        warnings=warnings,
    )


def summarize_rejections(reason_counts: Counter[str], total_rooms: int) -> list[str]:
    """Turn per-room rejection counters into clear diagnostic explanations."""
    if total_rooms == 0:
        return ["No rooms were provided in the inventory."]
    messages: list[str] = []
    labels = {
        "CAPACITY_EXCEEDED": "capacity insufficient",
        "EQUIPMENT_MISSING": "missing required equipment",
        "ROOM_MAINTENANCE": "room status is maintenance",
        "ROOM_INACTIVE": "room status is inactive",
        "ROOM_BLOCKED": "blocked by active maintenance room_block",
        "BOOKING_CONFLICT": "occupied by existing confirmed/pending_arbitration booking",
        "ROOM_TYPE_MISMATCH": "room type does not match required_room_type",
        "SPORTS_FACILITY_RESTRICTED": "sports_facility cannot be assigned to non-sports request",
        "CLOSED_WEEKDAY": "requested slot falls on a closed weekday",
        "OUTSIDE_OPENING_HOURS": "requested slot falls outside university opening hours",
        "SLOT_SPANS_MULTIPLE_DAYS": "requested slot spans multiple calendar days",
        "DURATION_EXCEEDED": "requested duration exceeds max_duration_minutes",
    }
    for code, count in reason_counts.most_common():
        desc = labels.get(code, code.lower())
        messages.append(f"{code}: {desc} ({count}/{total_rooms} rooms)")
    return messages
