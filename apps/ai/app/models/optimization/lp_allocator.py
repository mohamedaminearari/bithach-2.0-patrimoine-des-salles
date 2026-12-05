"""Linear Programming (MILP) room allocation optimizer built on PuLP (CBC).

Formulation:
- Decision variables:
    x[i, r] in {0, 1} for each hard-eligible (request i, room r) pair.
    u[i]    in {0, 1} (only when allow_partial_allocation=True) indicating request i is unassigned.
- Hard constraints (never violated):
    1. Only hard-eligible (i, r) pairs have variables (status, capacity, equipment, room_type,
       sports isolation, active room_blocks, existing blocking bookings, opening hours, max duration).
    2. Assignment completeness:
       - strict mode:  sum_r x[i, r] == 1  for all i
       - partial mode: sum_r x[i, r] + u[i] == 1  for all i
    3. Room non-overlap:
       For every room r and every pair of overlapping requests (i, j) that can both use r:
       x[i, r] + x[j, r] <= 1
    4. Optional group/instructor non-overlap:
       For every pair of overlapping requests (i, j) sharing a non-null group_id:
       sum_r x[i, r] + sum_r x[j, r] <= 1
- Soft objective (minimized):
    sum_{i, r} soft_cost(i, r) * x[i, r]
    + sum_i (UNASSIGNED_BASE_PENALTY * (100 - priority_i)) * u[i]   (partial mode only)
"""

from __future__ import annotations

import time
from collections import Counter

import pulp

from app.api.schemas.optimization import (
    AllocationMetrics,
    AssignmentExplanation,
    InfeasibleRequestExplanation,
    RoomAllocationRequest,
    RoomAllocationResponse,
)
from app.core.logging import get_logger
from app.data.loaders.payload_loader import load_facility_snapshot
from app.data.validation.domain_rules import UNKNOWN_UNIVERSITY_CONSTRAINTS, intervals_overlap
from app.models.optimization.constraints import (
    HARD_CONSTRAINTS_VERIFIED,
    RequestSpec,
    build_assignment_explanation,
    compute_soft_cost,
    evaluate_room_eligibility,
    summarize_rejections,
)

logger = get_logger(__name__)

# Lexicographically larger than any realistic sum of soft costs so assigning higher-priority
# requests always dominates soft preference trade-offs in partial allocation mode.
_UNASSIGNED_PRIORITY_SCALE = 10_000.0


def solve_room_allocation_lp(payload: RoomAllocationRequest) -> RoomAllocationResponse:
    """Solve room allocation using Mixed-Integer Linear Programming (PuLP CBC)."""
    start_ts = time.perf_counter()
    snapshot = load_facility_snapshot(
        rooms=payload.rooms,
        existing_bookings=payload.existing_bookings,
        room_blocks=payload.room_blocks,
    )
    options = payload.options

    specs: list[RequestSpec] = [
        RequestSpec(
            request_id=r.request_id,
            starts_at=r.starts_at,
            ends_at=r.ends_at,
            headcount=r.headcount,
            priority=r.priority or 1,
            required_equipment=tuple(r.required_equipment),
            required_room_type=r.required_room_type,
            preferred_room_type=r.preferred_room_type,
            preferred_building_id=r.preferred_building_id,
            preferred_room_id=r.preferred_room_id,
            current_room_id=r.current_room_id,
            department_id=r.department_id,
            group_id=r.group_id,
            max_duration_minutes=r.max_duration_minutes,
        )
        for r in payload.requests
    ]

    # Step 1: Precompute hard-eligible (request, room) pairs and soft costs.
    eligible_rooms: dict[int, list[int]] = {}
    soft_costs: dict[tuple[int, int], tuple[float, list[str]]] = {}
    rejection_counts_per_req: dict[int, Counter[str]] = {}

    for i, req in enumerate(specs):
        candidates: list[int] = []
        counts: Counter[str] = Counter()
        for r_idx, room in enumerate(payload.rooms):
            check = evaluate_room_eligibility(
                req=req,
                room=room,
                snapshot=snapshot,
                policy=payload.calendar_policy,
                strict_nominal_capacity=options.strict_nominal_capacity,
            )
            if check.eligible:
                candidates.append(r_idx)
                soft_costs[(i, r_idx)] = compute_soft_cost(req, room, options.weights)
            else:
                for reason in check.rejection_reasons:
                    counts[reason] += 1
        eligible_rooms[i] = candidates
        rejection_counts_per_req[i] = counts

    # Detect fixed-window group clashes upfront
    group_conflict_pairs: list[tuple[int, int]] = []
    for i in range(len(specs)):
        if not specs[i].group_id:
            continue
        for j in range(i + 1, len(specs)):
            if specs[i].group_id == specs[j].group_id and intervals_overlap(
                specs[i].starts_at, specs[i].ends_at, specs[j].starts_at, specs[j].ends_at
            ):
                group_conflict_pairs.append((i, j))

    # Fast-fail diagnostics when strict allocation is requested and some requests have 0 eligible rooms
    # or hard group conflicts exist.
    zero_candidate_indices = [i for i, cand in eligible_rooms.items() if not cand]
    if not options.allow_partial_allocation and (zero_candidate_indices or group_conflict_pairs):
        unassigned: list[InfeasibleRequestExplanation] = []
        for i in zero_candidate_indices:
            unassigned.append(
                InfeasibleRequestExplanation(
                    request_id=specs[i].request_id,
                    reasons=summarize_rejections(rejection_counts_per_req[i], len(payload.rooms)),
                    candidate_room_count=0,
                    blocked_by_reason_counts=dict(rejection_counts_per_req[i]),
                )
            )
        clashing_ids = {idx for pair in group_conflict_pairs for idx in pair}
        for i in sorted(clashing_ids):
            if i in zero_candidate_indices:
                continue
            peers = [
                specs[b if a == i else a].request_id
                for a, b in group_conflict_pairs
                if i in (a, b)
            ]
            unassigned.append(
                InfeasibleRequestExplanation(
                    request_id=specs[i].request_id,
                    reasons=[
                        f"GROUP_TIME_CONFLICT: overlaps in time with request(s) {peers} sharing group_id={specs[i].group_id!r}"
                    ],
                    candidate_room_count=len(eligible_rooms[i]),
                    blocked_by_reason_counts=dict(rejection_counts_per_req[i]),
                )
            )
        elapsed_ms = (time.perf_counter() - start_ts) * 1000.0
        return _infeasible_response(
            specs=specs,
            unassigned=unassigned,
            elapsed_ms=elapsed_ms,
        )

    # Step 2: Build MILP problem in PuLP
    prob = pulp.LpProblem("bithach_room_allocation", pulp.LpMinimize)

    x: dict[tuple[int, int], pulp.LpVariable] = {}
    for i, candidates in eligible_rooms.items():
        for r_idx in candidates:
            x[(i, r_idx)] = pulp.LpVariable(f"x_{i}_{r_idx}", cat=pulp.LpBinary)

    u: dict[int, pulp.LpVariable] = {}
    if options.allow_partial_allocation:
        for i in range(len(specs)):
            u[i] = pulp.LpVariable(f"u_{i}", cat=pulp.LpBinary)

    # Objective: minimize soft costs (+ priority-weighted unassigned penalties in partial mode)
    objective_terms: list[pulp.LpAffineExpression] = [
        soft_costs[(i, r_idx)][0] * var for (i, r_idx), var in x.items()
    ]
    if options.allow_partial_allocation:
        for i, req in enumerate(specs):
            # Priority 1 (class) gets highest weight (99 * scale); priority 5 (free_use) gets 95 * scale
            priority_weight = _UNASSIGNED_PRIORITY_SCALE * float(100 - req.priority)
            objective_terms.append(priority_weight * u[i])

    prob += pulp.lpSum(objective_terms), "total_objective"

    # Constraint 1: Each request assigned to exactly 1 room (or marked unassigned in partial mode)
    for i in range(len(specs)):
        assigned_sum = pulp.lpSum(x[(i, r_idx)] for r_idx in eligible_rooms[i])
        if options.allow_partial_allocation:
            prob += assigned_sum + u[i] == 1, f"assign_or_unassign_{i}"
        else:
            prob += assigned_sum == 1, f"assign_exact_{i}"

    # Constraint 2: No two overlapping requests assigned to the same room
    overlap_pairs: list[tuple[int, int]] = []
    for i in range(len(specs)):
        for j in range(i + 1, len(specs)):
            if intervals_overlap(specs[i].starts_at, specs[i].ends_at, specs[j].starts_at, specs[j].ends_at):
                overlap_pairs.append((i, j))

    for i, j in overlap_pairs:
        shared_rooms = set(eligible_rooms[i]).intersection(eligible_rooms[j])
        for r_idx in shared_rooms:
            prob += x[(i, r_idx)] + x[(j, r_idx)] <= 1, f"no_overlap_r{r_idx}_{i}_{j}"

    # Constraint 3: Optional group_id non-overlap across rooms
    for i, j in group_conflict_pairs:
        sum_i = pulp.lpSum(x[(i, r_idx)] for r_idx in eligible_rooms[i])
        sum_j = pulp.lpSum(x[(j, r_idx)] for r_idx in eligible_rooms[j])
        prob += sum_i + sum_j <= 1, f"group_no_overlap_{i}_{j}"

    # Step 3: Solve with CBC under time limit
    solver = pulp.PULP_CBC_CMD(msg=False, timeLimit=options.time_limit_seconds)
    status_code = prob.solve(solver)
    status_str = pulp.LpStatus.get(status_code, "Undefined")
    elapsed_ms = (time.perf_counter() - start_ts) * 1000.0
    logger.info("LP room allocation solved: status=%s requests=%d rooms=%d elapsed_ms=%.1f", status_str, len(specs), len(payload.rooms), elapsed_ms)

    if status_str not in ("Optimal",):
        # Provide contention-aware infeasibility explanations
        unassigned = _diagnose_contention_infeasibility(
            specs=specs,
            rooms=payload.rooms,
            eligible_rooms=eligible_rooms,
            overlap_pairs=overlap_pairs,
            rejection_counts_per_req=rejection_counts_per_req,
        )
        return _infeasible_response(
            specs=specs,
            unassigned=unassigned,
            elapsed_ms=elapsed_ms,
            status_override="time_limit" if status_str == "Not Solved" else "infeasible",
        )

    # Step 4: Extract verified solution
    assignments: list[AssignmentExplanation] = []
    unassigned_list: list[InfeasibleRequestExplanation] = []

    for i, req in enumerate(specs):
        chosen_r: int | None = None
        for r_idx in eligible_rooms[i]:
            val = pulp.value(x[(i, r_idx)])
            if val is not None and val > 0.5:
                chosen_r = r_idx
                break

        if chosen_r is not None:
            room = payload.rooms[chosen_r]
            sc, warns = soft_costs[(i, chosen_r)]
            assignments.append(build_assignment_explanation(req, room, sc, warns))
        else:
            reasons = summarize_rejections(rejection_counts_per_req[i], len(payload.rooms))
            if eligible_rooms[i]:
                reasons.insert(
                    0,
                    "RESOURCE_CONTENTION: all eligible rooms were allocated to overlapping higher-priority or competing requests.",
                )
            unassigned_list.append(
                InfeasibleRequestExplanation(
                    request_id=req.request_id,
                    reasons=reasons,
                    candidate_room_count=len(eligible_rooms[i]),
                    blocked_by_reason_counts=dict(rejection_counts_per_req[i]),
                )
            )

    total_soft = sum(a.soft_cost for a in assignments)
    total_waste = sum(a.seat_waste for a in assignments)
    avg_util = (
        round(sum(a.declared_capacity_utilization for a in assignments) / len(assignments), 4)
        if assignments
        else None
    )
    room_changes = sum(1 for a in assignments if a.room_changed)
    over_nominal = sum(1 for a in assignments if a.over_nominal_capacity)

    all_assigned = len(unassigned_list) == 0
    return RoomAllocationResponse(
        status="optimal" if all_assigned else "partial_optimal",
        solver_name="PuLP_CBC",
        feasible=all_assigned or options.allow_partial_allocation,
        objective_value=round(total_soft, 6),
        assignments=assignments,
        unassigned=unassigned_list,
        metrics=AllocationMetrics(
            total_requests=len(specs),
            assigned_count=len(assignments),
            unassigned_count=len(unassigned_list),
            total_seat_waste=total_waste,
            average_declared_capacity_utilization=avg_util,
            room_changes_count=room_changes,
            over_nominal_count=over_nominal,
            solve_time_ms=round(elapsed_ms, 2),
        ),
        hard_constraints_verified=HARD_CONSTRAINTS_VERIFIED,
        unknown_constraints_not_modeled=UNKNOWN_UNIVERSITY_CONSTRAINTS,
    )


def _diagnose_contention_infeasibility(
    specs: list[RequestSpec],
    rooms: list,
    eligible_rooms: dict[int, list[int]],
    overlap_pairs: list[tuple[int, int]],
    rejection_counts_per_req: dict[int, Counter[str]],
) -> list[InfeasibleRequestExplanation]:
    """Identify overlapping request clusters whose combined demand exceeds their union of eligible rooms."""
    explanations: list[InfeasibleRequestExplanation] = []
    overlap_adj: dict[int, set[int]] = {i: set() for i in range(len(specs))}
    for i, j in overlap_pairs:
        if set(eligible_rooms[i]).intersection(eligible_rooms[j]):
            overlap_adj[i].add(j)
            overlap_adj[j].add(i)

    for i, req in enumerate(specs):
        if not eligible_rooms[i]:
            explanations.append(
                InfeasibleRequestExplanation(
                    request_id=req.request_id,
                    reasons=summarize_rejections(rejection_counts_per_req[i], len(rooms)),
                    candidate_room_count=0,
                    blocked_by_reason_counts=dict(rejection_counts_per_req[i]),
                )
            )
            continue

        peers = sorted(overlap_adj[i])
        if peers:
            cluster = [i, *peers]
            union_rooms = set().union(*(eligible_rooms[idx] for idx in cluster))
            if len(cluster) > len(union_rooms):
                peer_ids = [specs[p].request_id for p in peers]
                room_codes = [rooms[r].code for r in sorted(union_rooms)]
                explanations.append(
                    InfeasibleRequestExplanation(
                        request_id=req.request_id,
                        reasons=[
                            (
                                f"RESOURCE_CONTENTION: overlaps with {peer_ids}, competing for only "
                                f"{len(union_rooms)} eligible room(s) ({room_codes})."
                            ),
                            *summarize_rejections(rejection_counts_per_req[i], len(rooms)),
                        ],
                        candidate_room_count=len(eligible_rooms[i]),
                        blocked_by_reason_counts=dict(rejection_counts_per_req[i]),
                    )
                )

    if not explanations:
        # General fallback if a multi-hop Hall's marriage violation occurred
        for i, req in enumerate(specs):
            explanations.append(
                InfeasibleRequestExplanation(
                    request_id=req.request_id,
                    reasons=[
                        "GLOBAL_INFEASIBILITY: overlapping requests cannot all be simultaneously placed into the available rooms without conflicts."
                    ],
                    candidate_room_count=len(eligible_rooms[i]),
                    blocked_by_reason_counts=dict(rejection_counts_per_req[i]),
                )
            )
    return explanations


def _infeasible_response(
    specs: list[RequestSpec],
    unassigned: list[InfeasibleRequestExplanation],
    elapsed_ms: float,
    status_override: str = "infeasible",
) -> RoomAllocationResponse:
    return RoomAllocationResponse(
        status="time_limit" if status_override == "time_limit" else "infeasible",
        solver_name="PuLP_CBC",
        feasible=False,
        objective_value=None,
        assignments=[],
        unassigned=unassigned,
        metrics=AllocationMetrics(
            total_requests=len(specs),
            assigned_count=0,
            unassigned_count=len(specs),
            total_seat_waste=0,
            average_declared_capacity_utilization=None,
            room_changes_count=0,
            over_nominal_count=0,
            solve_time_ms=round(elapsed_ms, 2),
        ),
        hard_constraints_verified=HARD_CONSTRAINTS_VERIFIED,
        unknown_constraints_not_modeled=UNKNOWN_UNIVERSITY_CONSTRAINTS,
    )
