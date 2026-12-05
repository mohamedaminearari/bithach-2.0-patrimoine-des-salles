"""Genetic Algorithm (GA) batch scheduling and alternative-generation optimizer.

Design highlights:
- Chromosome representation:
    Fixed-length integer vector `chromosome[i]` selecting a hard-eligible `(slot_idx, room_idx)` option
    for session `i` from `domains[i]`. Every single-session hard constraint (room status, capacity,
    equipment, room type, sports isolation, active maintenance blocks, existing blocking bookings,
    opening hours, max duration) is satisfied by construction.
- Lexicographic hard-constraint fitness:
    Every chromosome is evaluated as `(hard_violation_count, total_soft_cost)`, where
    `hard_violation_count` counts room-overlap and group_id-overlap clashes between sessions.
    Selection, elitism, and ranking strictly compare `(hard_violation_count, total_soft_cost)`:
    an invalid schedule (`hard_violation_count > 0`) can NEVER outrank a feasible schedule.
- Evolutionary operators:
    * Greedy conflict-minimizing + randomized initial population
    * Tournament selection
    * Uniform crossover
    * Conflict-aware mutation (preferentially mutating clashing genes) + uniform mutation
    * Elitism
    * Termination on max generations, stagnation limit, or wall-clock time limit
- Safety guarantee:
    Never presents an invalid schedule as feasible. If no zero-violation schedule is found,
    returns `status="infeasible"`, `feasible=False`, and structured diagnostics.
"""

from __future__ import annotations

import random
import time
from collections import Counter
from dataclasses import dataclass

from app.api.schemas.optimization import (
    AssignmentExplanation,
    GAEvaluationTrace,
    InfeasibleRequestExplanation,
    ScheduleAlternativeSolution,
    ScheduleOptimizationRequest,
    ScheduleOptimizationResponse,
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

_HARD_VIOLATION_DISPLAY_PENALTY = 1_000_000.0


@dataclass(frozen=True)
class CandidateOption:
    slot_idx: int
    room_idx: int
    spec: RequestSpec
    soft_cost: float
    warnings: tuple[str, ...]


@dataclass(frozen=True)
class EvaluatedIndividual:
    chromosome: tuple[int, ...]
    hard_violations: int
    soft_cost: float
    clashing_genes: frozenset[int]

    @property
    def sort_key(self) -> tuple[int, float]:
        return (self.hard_violations, self.soft_cost)

    @property
    def fitness_score(self) -> float:
        """Higher is better; feasible schedules are strictly in (0, 1], invalid schedules are negative."""
        if self.hard_violations > 0:
            return round(-(_HARD_VIOLATION_DISPLAY_PENALTY * self.hard_violations + self.soft_cost), 4)
        return round(1.0 / (1.0 + max(0.0, self.soft_cost)), 6)


def solve_schedule_ga(payload: ScheduleOptimizationRequest) -> ScheduleOptimizationResponse:
    """Optimize a batch of scheduling sessions across candidate slots and rooms using a GA."""
    start_ts = time.perf_counter()
    cfg = payload.ga_config
    rng = random.Random(cfg.random_seed)

    snapshot = load_facility_snapshot(
        rooms=payload.rooms,
        existing_bookings=payload.existing_bookings,
        room_blocks=payload.room_blocks,
    )

    # Step 1: Build hard-eligible (slot, room) domain for each session.
    domains: list[list[CandidateOption]] = []
    unschedulable: list[InfeasibleRequestExplanation] = []

    for session in payload.sessions:
        options: list[CandidateOption] = []
        reason_counts: Counter[str] = Counter()
        total_pairs = len(session.candidate_slots) * len(payload.rooms)

        for slot_idx, slot in enumerate(session.candidate_slots):
            slot_penalty = (
                0.0
                if session.preferred_slot_index is None or slot_idx == session.preferred_slot_index
                else 0.5
            )
            req_spec = RequestSpec(
                request_id=session.request_id,
                starts_at=slot.starts_at,
                ends_at=slot.ends_at,
                headcount=session.headcount,
                priority=session.priority or 1,
                required_equipment=tuple(session.required_equipment),
                required_room_type=session.required_room_type,
                preferred_room_type=session.preferred_room_type,
                preferred_building_id=session.preferred_building_id,
                preferred_room_id=None,
                current_room_id=session.current_room_id,
                department_id=session.department_id,
                group_id=session.group_id,
                max_duration_minutes=session.max_duration_minutes,
                slot_preference_penalty=slot_penalty,
            )
            for room_idx, room in enumerate(payload.rooms):
                check = evaluate_room_eligibility(
                    req=req_spec,
                    room=room,
                    snapshot=snapshot,
                    policy=payload.calendar_policy,
                    strict_nominal_capacity=cfg.strict_nominal_capacity,
                )
                if check.eligible:
                    sc, warns = compute_soft_cost(req_spec, room, cfg.weights)
                    options.append(
                        CandidateOption(
                            slot_idx=slot_idx,
                            room_idx=room_idx,
                            spec=req_spec,
                            soft_cost=sc,
                            warnings=tuple(warns),
                        )
                    )
                else:
                    for reason in check.rejection_reasons:
                        reason_counts[reason] += 1

        # Sort each domain by soft_cost ascending for faster greedy construction
        options.sort(key=lambda o: (o.soft_cost, o.slot_idx, o.room_idx))
        domains.append(options)

        if not options:
            unschedulable.append(
                InfeasibleRequestExplanation(
                    request_id=session.request_id,
                    reasons=summarize_rejections(reason_counts, total_pairs),
                    candidate_room_count=0,
                    blocked_by_reason_counts=dict(reason_counts),
                )
            )

    if unschedulable:
        elapsed_ms = (time.perf_counter() - start_ts) * 1000.0
        return ScheduleOptimizationResponse(
            status="infeasible",
            feasible=False,
            best_solution=None,
            alternatives=[],
            unschedulable_sessions=unschedulable,
            trace=GAEvaluationTrace(
                generations_executed=0,
                termination_reason="infeasible_domain",
                initial_best_soft_cost=None,
                final_best_soft_cost=None,
                solve_time_ms=round(elapsed_ms, 2),
            ),
            hard_constraints_verified=HARD_CONSTRAINTS_VERIFIED,
            unknown_constraints_not_modeled=UNKNOWN_UNIVERSITY_CONSTRAINTS,
        )

    num_genes = len(domains)

    def evaluate(chromosome: tuple[int, ...]) -> EvaluatedIndividual:
        hard_violations = 0
        soft_cost = 0.0
        clashing: set[int] = set()
        chosen = [domains[i][chromosome[i]] for i in range(num_genes)]

        for i in range(num_genes):
            opt_i = chosen[i]
            soft_cost += opt_i.soft_cost
            for j in range(i + 1, num_genes):
                opt_j = chosen[j]
                if not intervals_overlap(
                    opt_i.spec.starts_at,
                    opt_i.spec.ends_at,
                    opt_j.spec.starts_at,
                    opt_j.spec.ends_at,
                ):
                    continue
                if opt_i.room_idx == opt_j.room_idx:
                    hard_violations += 1
                    clashing.add(i)
                    clashing.add(j)
                if opt_i.spec.group_id is not None and opt_i.spec.group_id == opt_j.spec.group_id:
                    hard_violations += 1
                    clashing.add(i)
                    clashing.add(j)

        return EvaluatedIndividual(
            chromosome=chromosome,
            hard_violations=hard_violations,
            soft_cost=round(soft_cost, 6),
            clashing_genes=frozenset(clashing),
        )

    def make_greedy_individual() -> tuple[int, ...]:
        """Construct a conflict-minimizing randomized individual ordered by smallest domain first."""
        order = sorted(range(num_genes), key=lambda idx: (len(domains[idx]), rng.random()))
        genes = [0] * num_genes
        placed: list[CandidateOption] = []
        for idx in order:
            dom = domains[idx]
            # Evaluate top options and pick among zero-conflict options if available
            best_conflict_free: list[int] = []
            for opt_pos, opt in enumerate(dom):
                conflict = False
                for prev in placed:
                    if not intervals_overlap(
                        opt.spec.starts_at, opt.spec.ends_at, prev.spec.starts_at, prev.spec.ends_at
                    ):
                        continue
                    if opt.room_idx == prev.room_idx or (
                        opt.spec.group_id is not None and opt.spec.group_id == prev.spec.group_id
                    ):
                        conflict = True
                        break
                if not conflict:
                    best_conflict_free.append(opt_pos)
                    if len(best_conflict_free) >= 4:
                        break
            if best_conflict_free:
                pick_idx = rng.choice(best_conflict_free)
            else:
                pick_idx = rng.randrange(len(dom))
            genes[idx] = pick_idx
            placed.append(dom[pick_idx])
        return tuple(genes)

    def make_random_individual() -> tuple[int, ...]:
        return tuple(rng.randrange(len(domains[i])) for i in range(num_genes))

    # Step 2: Initial population (half greedy-randomized, half purely random for diversity)
    population: list[EvaluatedIndividual] = []
    greedy_count = max(2, cfg.population_size // 2)
    for idx in range(cfg.population_size):
        chrom = make_greedy_individual() if idx < greedy_count else make_random_individual()
        population.append(evaluate(chrom))

    population.sort(key=lambda ind: ind.sort_key)

    # Archive of distinct feasible solutions discovered across generations
    feasible_archive: dict[tuple[int, ...], EvaluatedIndividual] = {}
    for ind in population:
        if ind.hard_violations == 0:
            feasible_archive[ind.chromosome] = ind

    initial_best_soft = population[0].soft_cost if population[0].hard_violations == 0 else None
    best_ever = population[0]
    stagnant_generations = 0
    termination_reason = "max_generations"
    generations_executed = 0

    def tournament_select(pop: list[EvaluatedIndividual]) -> EvaluatedIndividual:
        contenders = rng.sample(pop, k=cfg.tournament_size)
        return min(contenders, key=lambda ind: ind.sort_key)

    def crossover(parent_a: tuple[int, ...], parent_b: tuple[int, ...]) -> tuple[list[int], list[int]]:
        if rng.random() > cfg.crossover_rate or num_genes < 2:
            return list(parent_a), list(parent_b)
        child_a: list[int] = []
        child_b: list[int] = []
        for i in range(num_genes):
            if rng.random() < 0.5:
                child_a.append(parent_a[i])
                child_b.append(parent_b[i])
            else:
                child_a.append(parent_b[i])
                child_b.append(parent_a[i])
        return child_a, child_b

    def mutate(genes: list[int], clashing_hint: frozenset[int]) -> tuple[int, ...]:
        # Targeted repair mutation for clashing genes
        if clashing_hint:
            for gene_idx in clashing_hint:
                if len(domains[gene_idx]) > 1 and rng.random() < 0.7:
                    genes[gene_idx] = rng.randrange(len(domains[gene_idx]))
        # Standard uniform mutation
        for i in range(num_genes):
            if len(domains[i]) > 1 and rng.random() < cfg.mutation_rate:
                genes[i] = rng.randrange(len(domains[i]))
        return tuple(genes)

    # Step 3: Evolutionary loop
    for gen in range(1, cfg.generations + 1):
        if time.perf_counter() - start_ts >= cfg.time_limit_seconds:
            termination_reason = "time_limit"
            break

        generations_executed = gen
        next_population: list[EvaluatedIndividual] = list(population[: cfg.elitism_count])

        while len(next_population) < cfg.population_size:
            p1 = tournament_select(population)
            p2 = tournament_select(population)
            c1_genes, c2_genes = crossover(p1.chromosome, p2.chromosome)
            hint = p1.clashing_genes | p2.clashing_genes

            ind1 = evaluate(mutate(c1_genes, hint))
            next_population.append(ind1)
            if ind1.hard_violations == 0:
                feasible_archive[ind1.chromosome] = ind1

            if len(next_population) < cfg.population_size:
                ind2 = evaluate(mutate(c2_genes, hint))
                next_population.append(ind2)
                if ind2.hard_violations == 0:
                    feasible_archive[ind2.chromosome] = ind2

        next_population.sort(key=lambda ind: ind.sort_key)
        population = next_population

        if population[0].sort_key < best_ever.sort_key:
            best_ever = population[0]
            stagnant_generations = 0
        else:
            stagnant_generations += 1

        if stagnant_generations >= cfg.stagnation_limit:
            termination_reason = "stagnation"
            break

    elapsed_ms = (time.perf_counter() - start_ts) * 1000.0
    logger.info(
        "GA scheduling finished: feasible_count=%d best_violations=%d gens=%d reason=%s elapsed_ms=%.1f",
        len(feasible_archive),
        best_ever.hard_violations,
        generations_executed,
        termination_reason,
        elapsed_ms,
    )

    if not feasible_archive:
        # Never return an invalid solution as feasible.
        clashing_explanations = [
            InfeasibleRequestExplanation(
                request_id=payload.sessions[i].request_id,
                reasons=[
                    "PAIRWISE_CONFLICT_UNRESOLVED: GA could not eliminate room or group_id overlaps with competing sessions within budget."
                ],
                candidate_room_count=len({o.room_idx for o in domains[i]}),
                blocked_by_reason_counts={},
            )
            for i in sorted(best_ever.clashing_genes)
        ]
        if not clashing_explanations:
            clashing_explanations = [
                InfeasibleRequestExplanation(
                    request_id=s.request_id,
                    reasons=["PAIRWISE_CONFLICT_UNRESOLVED: no conflict-free schedule found."],
                    candidate_room_count=len({o.room_idx for o in domains[idx]}),
                    blocked_by_reason_counts={},
                )
                for idx, s in enumerate(payload.sessions)
            ]
        return ScheduleOptimizationResponse(
            status="infeasible",
            feasible=False,
            best_solution=None,
            alternatives=[],
            unschedulable_sessions=clashing_explanations,
            trace=GAEvaluationTrace(
                generations_executed=generations_executed,
                termination_reason=termination_reason,
                initial_best_soft_cost=initial_best_soft,
                final_best_soft_cost=None,
                solve_time_ms=round(elapsed_ms, 2),
            ),
            hard_constraints_verified=HARD_CONSTRAINTS_VERIFIED,
            unknown_constraints_not_modeled=UNKNOWN_UNIVERSITY_CONSTRAINTS,
        )

    ranked_feasible = sorted(feasible_archive.values(), key=lambda ind: ind.sort_key)[: cfg.num_alternatives]
    alternatives: list[ScheduleAlternativeSolution] = []
    for rank, ind in enumerate(ranked_feasible, start=1):
        assignments: list[AssignmentExplanation] = []
        for gene_idx, opt_pos in enumerate(ind.chromosome):
            opt = domains[gene_idx][opt_pos]
            room = payload.rooms[opt.room_idx]
            assignments.append(
                build_assignment_explanation(opt.spec, room, opt.soft_cost, list(opt.warnings))
            )
        alternatives.append(
            ScheduleAlternativeSolution(
                rank=rank,
                feasible=True,
                hard_violation_count=0,
                fitness_score=ind.fitness_score,
                soft_cost=ind.soft_cost,
                assignments=assignments,
            )
        )

    return ScheduleOptimizationResponse(
        status="feasible",
        feasible=True,
        best_solution=alternatives[0],
        alternatives=alternatives,
        unschedulable_sessions=[],
        trace=GAEvaluationTrace(
            generations_executed=generations_executed,
            termination_reason=termination_reason,
            initial_best_soft_cost=initial_best_soft,
            final_best_soft_cost=alternatives[0].soft_cost,
            solve_time_ms=round(elapsed_ms, 2),
        ),
        hard_constraints_verified=HARD_CONSTRAINTS_VERIFIED,
        unknown_constraints_not_modeled=UNKNOWN_UNIVERSITY_CONSTRAINTS,
    )
