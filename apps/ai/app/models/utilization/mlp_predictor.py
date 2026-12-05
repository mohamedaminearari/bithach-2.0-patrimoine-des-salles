"""Multi-Layer Perceptron (MLP) utilization predictor with separate preprocessing, training,
evaluation, and inference stages.

Safeguards:
- Strictly requires `MIN_MLP_RECORDS = 60` historical observations before training.
- Evaluates the MLP on a held-out 20% test split side-by-side against `RuleBasedUtilizationBaseline`
  on the exact same split, reporting MAE, RMSE, and R².
- Never claims physical headcount/sensor occupancy: only predicts the explicit verified target
  (`scheduled_occupancy_rate`, `declared_capacity_utilization`, or `session_checkin_rate`).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from sklearn.compose import ColumnTransformer
from sklearn.model_selection import train_test_split
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from app.api.schemas.utilization import (
    HistoricalUtilizationRecord,
    UtilizationEvaluationComparison,
    UtilizationFeatureRecord,
    UtilizationTarget,
)
from app.data.preprocessing.time_features import utilization_records_to_dataframe
from app.evaluation.metrics import compute_mae, compute_r2, compute_rmse
from app.models.common.baseline import RuleBasedUtilizationBaseline

MIN_MLP_RECORDS = 60

NUMERIC_FEATURES = [
    "capacity",
    "log_capacity",
    "equipment_count",
    "dow_sin",
    "dow_cos",
    "hour_sin",
    "hour_cos",
    "month_sin",
    "month_cos",
    "declared_headcount_ratio",
    "has_declared_headcount",
    "is_exam_period",
    "is_open_day",
]

CATEGORICAL_FEATURES = [
    "room_type",
    "booking_type",
    "building_id",
]


def build_preprocessor() -> ColumnTransformer:
    """Create a scikit-learn preprocessing transformer (separate from training/inference)."""
    return ColumnTransformer(
        transformers=[
            ("num", StandardScaler(), NUMERIC_FEATURES),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), CATEGORICAL_FEATURES),
        ],
        remainder="drop",
    )


@dataclass
class TrainedMLPUtilizationModel:
    target: UtilizationTarget
    pipeline: Pipeline
    evaluation: UtilizationEvaluationComparison


def train_and_evaluate_mlp(
    records: list[HistoricalUtilizationRecord],
    target: UtilizationTarget,
    random_seed: int = 42,
) -> TrainedMLPUtilizationModel:
    """Train a scikit-learn MLPRegressor and benchmark it against RuleBasedUtilizationBaseline.

    1. Splits records deterministically into 80% train / 20% held-out test.
    2. Fits both the MLP pipeline and the RuleBasedUtilizationBaseline on the train split.
    3. Computes honest held-out metrics (MAE, RMSE, R²) on the test split.
    4. Refits the final MLP pipeline on all provided records for inference.
    """
    if len(records) < MIN_MLP_RECORDS:
        raise ValueError(
            f"At least {MIN_MLP_RECORDS} historical records are required to train the MLP model (got {len(records)})."
        )

    indices = np.arange(len(records))
    train_idx, test_idx = train_test_split(indices, test_size=0.2, random_state=random_seed)

    train_records = [records[int(i)] for i in train_idx]
    test_records = [records[int(i)] for i in test_idx]

    x_train_df = utilization_records_to_dataframe(train_records)
    y_train = np.array([r.target_value for r in train_records], dtype=float)
    x_test_df = utilization_records_to_dataframe(test_records)
    y_test = np.array([r.target_value for r in test_records], dtype=float)

    def _new_pipeline(n_samples: int) -> Pipeline:
        if n_samples < 500:
            mlp = MLPRegressor(
                hidden_layer_sizes=(24, 12),
                activation="relu",
                solver="lbfgs",
                alpha=0.1,
                max_iter=500,
                random_state=random_seed,
            )
        else:
            mlp = MLPRegressor(
                hidden_layer_sizes=(32, 16),
                activation="relu",
                solver="adam",
                alpha=1e-2,
                max_iter=500,
                early_stopping=True,
                validation_fraction=0.15,
                n_iter_no_change=20,
                random_state=random_seed,
            )
        return Pipeline(
            steps=[
                ("preprocess", build_preprocessor()),
                ("mlp", mlp),
            ]
        )

    eval_pipe = _new_pipeline(len(train_records))
    eval_pipe.fit(x_train_df, y_train)
    upper = 2.0 if target == "declared_capacity_utilization" else 1.0
    mlp_test_preds = np.clip(eval_pipe.predict(x_test_df), 0.0, upper)

    baseline = RuleBasedUtilizationBaseline(target=target).fit(train_records)
    base_test_preds = baseline.predict_batch(test_records)

    mlp_mae = compute_mae(y_test, mlp_test_preds)
    mlp_rmse = compute_rmse(y_test, mlp_test_preds)
    mlp_r2 = compute_r2(y_test, mlp_test_preds)
    base_mae = compute_mae(y_test, base_test_preds)
    base_rmse = compute_rmse(y_test, base_test_preds)

    # Refit final inference model on full supplied historical dataset
    full_df = utilization_records_to_dataframe(records)
    full_y = np.array([r.target_value for r in records], dtype=float)
    final_pipe = _new_pipeline(len(records))
    final_pipe.fit(full_df, full_y)

    evaluation = UtilizationEvaluationComparison(
        evaluated=True,
        train_samples=len(train_records),
        test_samples=len(test_records),
        mlp_mae=round(mlp_mae, 4),
        mlp_rmse=round(mlp_rmse, 4),
        mlp_r2=round(mlp_r2, 4) if mlp_r2 is not None else None,
        baseline_mae=round(base_mae, 4),
        baseline_rmse=round(base_rmse, 4),
        note=(
            f"Evaluated on held-out 20% split ({len(test_records)} samples). "
            "Metrics reflect only the supplied dataset and must not be extrapolated to unseen semesters."
        ),
    )

    return TrainedMLPUtilizationModel(
        target=target,
        pipeline=final_pipe,
        evaluation=evaluation,
    )


def predict_mlp(
    model: TrainedMLPUtilizationModel,
    targets: list[UtilizationFeatureRecord],
) -> list[tuple[float, str]]:
    """Run inference with a trained MLP model, enforcing domain bounds and closed-day rules."""
    df = utilization_records_to_dataframe(targets)
    upper = 2.0 if model.target == "declared_capacity_utilization" else 1.0
    raw_preds = np.clip(model.pipeline.predict(df), 0.0, upper)

    results: list[tuple[float, str]] = []
    for rec, pred in zip(targets, raw_preds):
        if not rec.is_open_day and model.target == "scheduled_occupancy_rate":
            results.append((0.0, "closed_day_rule"))
        else:
            results.append((round(float(pred), 4), "mlp_regressor_inference"))
    return results
