"""Optional LSTM demand forecaster with strict data-sufficiency gating.

Important safeguards:
1. PyTorch is an optional dependency (`requirements-lstm.txt`). The microservice starts and
   operates cleanly without it, using `RuleBasedDemandBaseline`.
2. Even when PyTorch is installed, the LSTM model will NOT train on sparse data (requires at
   least `MIN_LSTM_HISTORY_DAYS = 180` continuous daily observations) and is NEVER pre-trained
   on synthetic data presented as real.
3. The sequence-window preparation pipeline (`build_sequence_dataset`) is pure NumPy so it can
   be validated and unit-tested deterministically without PyTorch.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
import pandas as pd

from app.api.schemas.common import CalendarPolicyInput
from app.api.schemas.forecasting import (
    DailyDemandForecastPoint,
    ForecastEvaluationSummary,
    LSTMReadinessReport,
)
from app.data.preprocessing.time_features import extract_calendar_features
from app.evaluation.metrics import compute_mae, compute_rmse

try:  # pragma: no cover - optional heavy dependency
    import torch
    import torch.nn as nn

    TORCH_AVAILABLE = True
except ImportError:
    torch = None  # type: ignore[assignment]
    nn = None  # type: ignore[assignment]
    TORCH_AVAILABLE = False

MIN_LSTM_HISTORY_DAYS = 180
DEFAULT_SEQUENCE_LENGTH = 14
FEATURE_COLUMNS = ["target_scaled", "dow_sin", "dow_cos", "doy_sin", "doy_cos", "is_open_float"]


@dataclass(frozen=True)
class PreparedSequenceData:
    X: np.ndarray  # shape: (num_samples, seq_len, num_features)
    y: np.ndarray  # shape: (num_samples,)
    scale_max: float


def assess_lstm_readiness(observed_days: int) -> LSTMReadinessReport:
    """Report honestly whether the optional LSTM model can be used on the supplied history."""
    if not TORCH_AVAILABLE:
        return LSTMReadinessReport(
            torch_installed=False,
            observed_days=observed_days,
            minimum_days_required=MIN_LSTM_HISTORY_DAYS,
            eligible_for_lstm=False,
            reason=(
                "Optional PyTorch dependency is not installed (see requirements-lstm.txt). "
                "Using deterministic rule-based weekday baseline."
            ),
        )
    if observed_days < MIN_LSTM_HISTORY_DAYS:
        return LSTMReadinessReport(
            torch_installed=True,
            observed_days=observed_days,
            minimum_days_required=MIN_LSTM_HISTORY_DAYS,
            eligible_for_lstm=False,
            reason=(
                f"Insufficient historical span ({observed_days} day(s) observed; minimum "
                f"{MIN_LSTM_HISTORY_DAYS} days required for LSTM sequence training). "
                "Using deterministic rule-based weekday baseline."
            ),
        )
    return LSTMReadinessReport(
        torch_installed=True,
        observed_days=observed_days,
        minimum_days_required=MIN_LSTM_HISTORY_DAYS,
        eligible_for_lstm=True,
        reason="PyTorch is installed and historical span meets the minimum threshold for LSTM training.",
    )


def build_sequence_dataset(
    daily_df: pd.DataFrame,
    sequence_length: int = DEFAULT_SEQUENCE_LENGTH,
) -> PreparedSequenceData:
    """Transform a daily demand DataFrame into sliding-window `(X, y)` NumPy arrays."""
    if len(daily_df) <= sequence_length:
        raise ValueError(
            f"Need strictly more than {sequence_length} daily rows to build sequences (got {len(daily_df)})."
        )

    raw_targets = daily_df["target"].to_numpy(dtype=np.float32)
    scale_max = float(np.max(raw_targets))
    if scale_max <= 0.0:
        scale_max = 1.0

    scaled = raw_targets / scale_max
    is_open = daily_df["is_open_day"].astype(np.float32).to_numpy()
    matrix = np.column_stack(
        [
            scaled,
            daily_df["dow_sin"].to_numpy(dtype=np.float32),
            daily_df["dow_cos"].to_numpy(dtype=np.float32),
            daily_df["doy_sin"].to_numpy(dtype=np.float32),
            daily_df["doy_cos"].to_numpy(dtype=np.float32),
            is_open,
        ]
    )

    x_list: list[np.ndarray] = []
    y_list: list[float] = []
    for end_idx in range(sequence_length, len(matrix)):
        x_list.append(matrix[end_idx - sequence_length : end_idx])
        y_list.append(float(scaled[end_idx]))

    return PreparedSequenceData(
        X=np.asarray(x_list, dtype=np.float32),
        y=np.asarray(y_list, dtype=np.float32),
        scale_max=scale_max,
    )


def train_and_forecast_lstm(
    daily_df: pd.DataFrame,
    start_date: date,
    horizon_days: int,
    policy: CalendarPolicyInput,
    sequence_length: int = DEFAULT_SEQUENCE_LENGTH,
    epochs: int = 25,
    random_seed: int = 42,
) -> tuple[list[DailyDemandForecastPoint], ForecastEvaluationSummary]:  # pragma: no cover - requires optional torch
    """Train a lightweight PyTorch LSTM on chronological train/validation split and roll forward.

    Only invoked when `TORCH_AVAILABLE` is True and `len(daily_df) >= MIN_LSTM_HISTORY_DAYS`.
    """
    if not TORCH_AVAILABLE:
        raise RuntimeError("PyTorch is not installed. Install apps/ai/requirements-lstm.txt to enable LSTM.")
    if len(daily_df) < MIN_LSTM_HISTORY_DAYS:
        raise ValueError(f"LSTM requires at least {MIN_LSTM_HISTORY_DAYS} daily observations.")

    torch.manual_seed(random_seed)
    seq_data = build_sequence_dataset(daily_df, sequence_length=sequence_length)
    n_samples = len(seq_data.X)
    split_idx = max(1, int(n_samples * 0.8))

    x_train = torch.tensor(seq_data.X[:split_idx], dtype=torch.float32)
    y_train = torch.tensor(seq_data.y[:split_idx], dtype=torch.float32).unsqueeze(-1)
    x_val = torch.tensor(seq_data.X[split_idx:], dtype=torch.float32)
    y_val_np = seq_data.y[split_idx:] * seq_data.scale_max

    class _DemandLSTM(nn.Module):
        def __init__(self, input_size: int, hidden_size: int = 32) -> None:
            super().__init__()
            self.lstm = nn.LSTM(input_size=input_size, hidden_size=hidden_size, num_layers=1, batch_first=True)
            self.head = nn.Linear(hidden_size, 1)

        def forward(self, x: "torch.Tensor") -> "torch.Tensor":
            out, _ = self.lstm(x)
            return self.head(out[:, -1, :])

    model = _DemandLSTM(input_size=seq_data.X.shape[2])
    optimizer = torch.optim.Adam(model.parameters(), lr=0.01)
    loss_fn = nn.MSELoss()

    model.train()
    for _ in range(epochs):
        optimizer.zero_grad()
        preds = model(x_train)
        loss = loss_fn(preds, y_train)
        loss.backward()
        optimizer.step()

    model.eval()
    with torch.no_grad():
        val_preds_np = np.clip(model(x_val).squeeze(-1).numpy(), 0.0, None) * seq_data.scale_max

    mae = compute_mae(y_val_np, val_preds_np)
    rmse = compute_rmse(y_val_np, val_preds_np)
    evaluation = ForecastEvaluationSummary(
        evaluated=True,
        evaluation_samples=len(y_val_np),
        mae=round(mae, 4),
        rmse=round(rmse, 4),
        note=f"Chronological holdout on final {len(y_val_np)} sequence samples (LSTM epochs={epochs}).",
    )

    # Autoregressive roll-forward over horizon_days
    rolling_window = seq_data.X[-1].copy()
    forecasts: list[DailyDemandForecastPoint] = []
    with torch.no_grad():
        for offset in range(horizon_days):
            target_day = start_date + timedelta(days=offset)
            cal = extract_calendar_features(target_day, policy)
            is_open = bool(cal["is_open_day"])
            dow = int(cal["weekday"])

            if not is_open:
                pred_val = 0.0
                basis = "closed_weekday_rule"
            else:
                inp = torch.tensor(rolling_window[np.newaxis, :, :], dtype=torch.float32)
                pred_scaled = float(max(0.0, model(inp).item()))
                pred_val = pred_scaled * seq_data.scale_max
                basis = "lstm_autoregressive_prediction"

            next_row = np.array(
                [
                    pred_val / seq_data.scale_max,
                    float(cal["dow_sin"]),
                    float(cal["dow_cos"]),
                    float(cal["doy_sin"]),
                    float(cal["doy_cos"]),
                    1.0 if is_open else 0.0,
                ],
                dtype=np.float32,
            )
            rolling_window = np.vstack([rolling_window[1:], next_row])
            forecasts.append(
                DailyDemandForecastPoint(
                    date=target_day,
                    weekday=dow,
                    is_open_day=is_open,
                    predicted_value=round(pred_val, 3),
                    lower_bound=round(max(0.0, pred_val - rmse), 3),
                    upper_bound=round(pred_val + rmse, 3),
                    basis=basis,
                )
            )

    return forecasts, evaluation
