"""Service orchestration for room utilization prediction (MLP + Rule-Based Baseline)."""

from __future__ import annotations

import numpy as np
from sklearn.model_selection import train_test_split

from app.api.schemas.common import UNDERUTILIZED_THRESHOLD
from app.api.schemas.utilization import (
    TARGET_DEFINITIONS,
    UtilizationEvaluationComparison,
    UtilizationPredictRequest,
    UtilizationPredictResponse,
    UtilizationPredictionItem,
)
from app.core.logging import get_logger
from app.evaluation.metrics import compute_mae, compute_rmse
from app.models.common.baseline import RuleBasedUtilizationBaseline
from app.models.utilization.mlp_predictor import (
    MIN_MLP_RECORDS,
    predict_mlp,
    train_and_evaluate_mlp,
)

logger = get_logger(__name__)


def run_utilization_prediction(payload: UtilizationPredictRequest) -> UtilizationPredictResponse:
    """Predict room utilization using MLP (when sufficient history exists) or deterministic baseline."""
    history = payload.historical_records
    n_hist = len(history)
    warnings: list[str] = []

    # Case 1: Empty history -> deterministic fallback
    if n_hist == 0:
        warnings.append(
            "No historical utilization records were supplied. Returning deterministic cold-start fallback."
        )
        baseline = RuleBasedUtilizationBaseline(target=payload.target).fit([])
        items = _format_predictions(
            payload=payload,
            pairs=[baseline.predict_one(t) for t in payload.targets],
        )
        return UtilizationPredictResponse(
            target=payload.target,
            target_definition=TARGET_DEFINITIONS[payload.target],
            model_used="rule_based_empty_fallback",
            data_status="insufficient_history",
            historical_records_used=0,
            minimum_records_for_mlp=MIN_MLP_RECORDS,
            predictions=items,
            evaluation=UtilizationEvaluationComparison(
                evaluated=False,
                train_samples=0,
                test_samples=0,
                note="No historical dataset provided; no accuracy can be claimed.",
            ),
            warnings=warnings,
        )

    # Case 2: MLP requested or auto-selected AND >= MIN_MLP_RECORDS
    can_use_mlp = n_hist >= MIN_MLP_RECORDS
    want_mlp = payload.preferred_model in ("auto", "mlp")

    if want_mlp and can_use_mlp:
        logger.info("Training and evaluating MLP utilization predictor on %d records", n_hist)
        trained = train_and_evaluate_mlp(
            records=history,
            target=payload.target,
            random_seed=payload.random_seed,
        )
        pairs = predict_mlp(trained, payload.targets)
        items = _format_predictions(payload=payload, pairs=pairs)
        if (
            trained.evaluation.mlp_mae is not None
            and trained.evaluation.baseline_mae is not None
            and trained.evaluation.mlp_mae > trained.evaluation.baseline_mae
        ):
            warnings.append(
                f"Held-out MLP MAE ({trained.evaluation.mlp_mae}) exceeded RuleBasedUtilizationBaseline MAE "
                f"({trained.evaluation.baseline_mae}) on this dataset; consider preferring baseline until more data is collected."
            )
        return UtilizationPredictResponse(
            target=payload.target,
            target_definition=TARGET_DEFINITIONS[payload.target],
            model_used="mlp_regressor",
            data_status="sufficient_for_mlp",
            historical_records_used=n_hist,
            minimum_records_for_mlp=MIN_MLP_RECORDS,
            predictions=items,
            evaluation=trained.evaluation,
            warnings=warnings,
        )

    if payload.preferred_model == "mlp" and not can_use_mlp:
        warnings.append(
            f"MLP requested but only {n_hist} historical record(s) supplied (minimum {MIN_MLP_RECORDS} required). "
            "Falling back to RuleBasedUtilizationBaseline."
        )

    # Case 3: Rule-based historical-statistics baseline (+ honest holdout if >= 10 records)
    baseline = RuleBasedUtilizationBaseline(target=payload.target).fit(history)
    pairs = [baseline.predict_one(t) for t in payload.targets]
    items = _format_predictions(payload=payload, pairs=pairs)

    if n_hist >= 10:
        indices = np.arange(n_hist)
        tr_idx, te_idx = train_test_split(indices, test_size=0.2, random_state=payload.random_seed)
        tr_recs = [history[int(i)] for i in tr_idx]
        te_recs = [history[int(i)] for i in te_idx]
        eval_base = RuleBasedUtilizationBaseline(target=payload.target).fit(tr_recs)
        preds = eval_base.predict_batch(te_recs)
        actuals = np.array([r.target_value for r in te_recs], dtype=float)
        evaluation = UtilizationEvaluationComparison(
            evaluated=True,
            train_samples=len(tr_recs),
            test_samples=len(te_recs),
            baseline_mae=round(compute_mae(actuals, preds), 4),
            baseline_rmse=round(compute_rmse(actuals, preds), 4),
            note=f"Baseline evaluated on held-out 20% split ({len(te_recs)} samples); MLP skipped.",
        )
    else:
        warnings.append(
            f"Very small historical sample ({n_hist} record(s)); holdout evaluation skipped."
        )
        evaluation = UtilizationEvaluationComparison(
            evaluated=False,
            train_samples=n_hist,
            test_samples=0,
            note="At least 10 historical records are needed for a holdout baseline evaluation.",
        )

    return UtilizationPredictResponse(
        target=payload.target,
        target_definition=TARGET_DEFINITIONS[payload.target],
        model_used="rule_based_utilization_baseline",
        data_status="sufficient_for_mlp" if can_use_mlp else "baseline_only",
        historical_records_used=n_hist,
        minimum_records_for_mlp=MIN_MLP_RECORDS,
        predictions=items,
        evaluation=evaluation,
        warnings=warnings,
    )


def _format_predictions(
    payload: UtilizationPredictRequest,
    pairs: list[tuple[float, str]],
) -> list[UtilizationPredictionItem]:
    items: list[UtilizationPredictionItem] = []
    for rec, (val, basis) in zip(payload.targets, pairs):
        underutilized = (
            payload.target == "scheduled_occupancy_rate"
            and rec.is_open_day
            and val < UNDERUTILIZED_THRESHOLD
        )
        items.append(
            UtilizationPredictionItem(
                room_id=rec.room_id,
                room_code=rec.room_code,
                weekday=rec.weekday,
                hour=rec.hour,
                month=rec.month,
                predicted_value=val,
                underutilized_flag=underutilized,
                basis=basis,
            )
        )
    return items
