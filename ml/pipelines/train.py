"""Year-round broiler price forecasting and day-over-day movement training pipeline."""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib_cache")

import joblib
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from catboost import CatBoostClassifier, CatBoostRegressor
from sklearn.ensemble import (
    ExtraTreesClassifier,
    ExtraTreesRegressor,
    HistGradientBoostingClassifier,
    HistGradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    confusion_matrix,
    f1_score,
    log_loss,
    mean_absolute_error,
    mean_squared_error,
    r2_score,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.utils.class_weight import compute_sample_weight

try:
    from xgboost import XGBClassifier, XGBRegressor

    HAS_XGBOOST = True
except Exception as exc:
    XGBClassifier = XGBRegressor = None
    HAS_XGBOOST = False
    print(f"Note: XGBoost unavailable ({exc.__class__.__name__}); skipping XGBoost.")

try:
    from lightgbm import LGBMClassifier, LGBMRegressor

    HAS_LIGHTGBM = True
except Exception as exc:
    LGBMClassifier = LGBMRegressor = None
    HAS_LIGHTGBM = False
    print(f"Note: LightGBM unavailable ({exc.__class__.__name__}); skipping LightGBM.")

from features import (
    DIRECTION_LABELS,
    SEASONAL_RIDGE_COLS,
    add_horizon_features,
    classify_dod_movement,
    direction_to_color,
    make_origin_features,
)

TRAIN_HORIZONS = [
    1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 30, 45, 60, 75, 90, 120, 150, 180, 210, 240, 270, 300, 330, 365
]
CALENDAR_TRAIN_HORIZONS = [2, 3, 5, 7, 10, 14, 21, 30, 60, 90, 180, 270, 365]
EVAL_HORIZONS = [1, 3, 7, 15, 30, 90, 180, 365]
RESIDUAL_BUCKET_EDGES = [1, 3, 7, 15, 30, 60, 90, 180, 365]
MIN_HISTORY_DAYS = 91
LABEL_TO_ID = {lbl: idx for idx, lbl in enumerate(DIRECTION_LABELS)}
ID_TO_LABEL = {idx: lbl for idx, lbl in enumerate(DIRECTION_LABELS)}

CALENDAR_DIR_BASE_COLS = [
    "horizon_days",
    "log_horizon",
    "target_day_sin",
    "target_day_cos",
    "target_halfyear_sin",
    "target_halfyear_cos",
    "target_week_sin",
    "target_week_cos",
    "target_is_bd_weekend",
    "volatility_7",
    "volatility_14",
    "volatility_30",
    "mean_gap_30",
    "ema_gap_30",
    "expected_cum_pct",
    "expected_dod_pct",
    "expected_dod_abs_pct",
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train AgriMind year-round broiler price & DoD direction models.")
    parser.add_argument("--csv", type=Path, default=Path("AgriMind_Bangladesh_Broiler_Market_Data.csv"))
    parser.add_argument("--out-dir", type=Path, default=Path("AgriMind_Broiler_Results_V3"))
    parser.add_argument("--max-horizon", type=int, default=365)
    parser.add_argument("--dod-threshold-mode", choices=("pct", "bdt"), default="pct")
    parser.add_argument("--dod-threshold-value", type=float, default=0.75)
    parser.add_argument("--data-mode", choices=("simulated", "real"), default="simulated")
    parser.add_argument("--price-type", choices=("retail", "wholesale", "farmgate"), default="retail")
    parser.add_argument("--zip-name", type=str, default="AgriMind_Broiler_Training_Results_V3")
    parser.add_argument("--no-zip", action="store_true")
    parser.add_argument("--seed", type=int, default=42)
    return parser.parse_args()


def load_and_audit_dataset(csv_path: Path, data_mode: str, price_type: str, max_horizon: int) -> pd.DataFrame:
    raw = pd.read_csv(csv_path)
    required = ["Date", "Broiler_Price"]
    if not set(required).issubset(raw.columns):
        raise ValueError(f"Required columns: {required}; found {list(raw.columns)}")
    if (
        data_mode == "real"
        and "Data_Source" in raw
        and raw["Data_Source"].astype(str).str.contains("synth|simulat|scenario", case=False, regex=True).any()
    ):
        raise ValueError("Simulated rows cannot be labeled as real.")

    df = raw[required].copy()
    df["Date"] = pd.to_datetime(df["Date"], errors="raise").dt.normalize()
    df["Broiler_Price"] = pd.to_numeric(df["Broiler_Price"], errors="raise")
    if df.isna().any().any() or not np.isfinite(df["Broiler_Price"]).all() or (df["Broiler_Price"] <= 0).any():
        raise ValueError("Dates/prices must be present, finite, and positive.")

    df = df.sort_values("Date").reset_index(drop=True)
    if df["Date"].duplicated().any():
        raise ValueError("Duplicate dates detected. Provide one market/price-type series only.")
    if not df["Date"].diff().dropna().eq(pd.Timedelta(days=1)).all():
        raise ValueError("Dates must be daily and continuous.")
    if len(df) < MIN_HISTORY_DAYS + max_horizon + 60:
        raise ValueError(f"At least {MIN_HISTORY_DAYS + max_horizon + 60} daily rows required.")

    print(
        f"Loaded {len(df):,} daily rows | {df['Date'].min().date()} to {df['Date'].max().date()} "
        f"| mode={data_mode.upper()} | price_type={price_type}"
    )
    return df


def build_panel(
    origin_features: pd.DataFrame,
    df: pd.DataFrame,
    origin_indices: np.ndarray,
    horizons: list[int],
    threshold_value: float,
    threshold_mode: str,
) -> tuple[pd.DataFrame, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Expand (origin, horizon) pairs into tabular features and regression/classification targets."""
    prices = df["Broiler_Price"].to_numpy(dtype=np.float64)
    dates = df["Date"].to_numpy()
    if len(origin_indices) == 0:
        raise ValueError("origin_indices cannot be empty.")

    if np.max(origin_indices) + max(horizons) < len(df):
        rep_idx = np.repeat(origin_indices, len(horizons))
        rep_h = np.tile(np.asarray(horizons, dtype=np.int64), len(origin_indices))
    else:
        pair_o, pair_h = [], []
        n_rows = len(df)
        for h in horizons:
            ok = origin_indices[origin_indices + h < n_rows]
            if len(ok):
                pair_o.append(ok)
                pair_h.append(np.full(len(ok), h, dtype=np.int64))
        rep_idx = np.concatenate(pair_o)
        rep_h = np.concatenate(pair_h)

    X_panel = add_horizon_features(origin_features.iloc[rep_idx], dates[rep_idx], rep_h)
    origin_p = prices[rep_idx]
    target_p = prices[rep_idx + rep_h]
    prev_p = prices[rep_idx + rep_h - 1]
    y_pct = 100.0 * (target_p / origin_p - 1.0)
    y_dir_str = classify_dod_movement(prev_p, target_p, threshold_value=threshold_value, threshold_mode=threshold_mode)
    y_dir = np.asarray([LABEL_TO_ID[s] for s in y_dir_str], dtype=np.int64)
    return X_panel, y_pct, y_dir, rep_idx, rep_h


def make_price_regressor(name: str, seed: int):
    if name == "SeasonalRidge":
        return Pipeline([("scaler", StandardScaler()), ("ridge", Ridge(alpha=300.0))])
    if name == "RandomForest":
        return RandomForestRegressor(
            n_estimators=140, max_depth=12, min_samples_leaf=20, max_features=0.7, max_samples=0.6, n_jobs=-1, random_state=seed
        )
    if name == "ExtraTrees":
        return ExtraTreesRegressor(
            n_estimators=160, max_depth=12, min_samples_leaf=20, max_features=0.7, n_jobs=-1, random_state=seed
        )
    if name == "HistGradientBoosting":
        return HistGradientBoostingRegressor(
            max_iter=250, max_leaf_nodes=23, learning_rate=0.03, min_samples_leaf=40, random_state=seed
        )
    if name == "XGBoost":
        return XGBRegressor(
            n_estimators=300,
            max_depth=4,
            learning_rate=0.035,
            subsample=0.85,
            colsample_bytree=0.85,
            min_child_weight=20,
            n_jobs=-1,
            random_state=seed,
            objective="reg:squarederror",
            tree_method="hist",
        )
    if name == "LightGBM":
        return LGBMRegressor(
            n_estimators=300,
            num_leaves=23,
            learning_rate=0.035,
            min_child_samples=35,
            subsample=0.85,
            colsample_bytree=0.85,
            n_jobs=-1,
            random_state=seed,
            verbosity=-1,
        )
    if name == "CatBoost":
        return CatBoostRegressor(
            iterations=350, depth=5, learning_rate=0.04, random_seed=seed, verbose=False, thread_count=-1, allow_writing_files=False
        )
    raise ValueError(f"Unknown price model: {name}")


def fit_price_regressor(model, name: str, X: pd.DataFrame, y: np.ndarray, horizons: np.ndarray):
    cols = SEASONAL_RIDGE_COLS if name == "SeasonalRidge" else list(X.columns)
    weights = 1.0 / np.sqrt(np.maximum(horizons, 1.0))
    if name == "SeasonalRidge":
        model.fit(X[cols], y, ridge__sample_weight=weights)
    else:
        model.fit(X[cols], y, sample_weight=weights)
    return model, cols


def predict_price_regressor(model, name: str, X: pd.DataFrame) -> np.ndarray:
    if name == "Persistence":
        return np.zeros(len(X), dtype=np.float64)
    cols = SEASONAL_RIDGE_COLS if name == "SeasonalRidge" else list(X.columns)
    return np.asarray(model.predict(X[cols]), dtype=np.float64)


def make_direction_classifier(name: str, seed: int, scope: str = "nextday"):
    depth = 10 if scope == "nextday" else 10
    min_leaf = 15 if scope == "nextday" else 25
    if name == "LogisticRegression":
        return Pipeline(
            [("scaler", StandardScaler()), ("clf", LogisticRegression(max_iter=500, class_weight="balanced", C=0.5, random_state=seed))]
        )
    if name == "RandomForest":
        return RandomForestClassifier(
            n_estimators=180,
            max_depth=depth,
            min_samples_leaf=min_leaf,
            max_features=0.6,
            max_samples=0.7,
            class_weight="balanced_subsample",
            n_jobs=-1,
            random_state=seed,
        )
    if name == "ExtraTrees":
        return ExtraTreesClassifier(
            n_estimators=200,
            max_depth=depth,
            min_samples_leaf=min_leaf,
            max_features=0.6,
            class_weight="balanced_subsample",
            n_jobs=-1,
            random_state=seed,
        )
    if name == "HistGradientBoosting":
        return HistGradientBoostingClassifier(
            max_iter=180,
            max_leaf_nodes=15,
            learning_rate=0.03,
            min_samples_leaf=35,
            class_weight="balanced",
            random_state=seed,
        )
    if name == "XGBoost":
        return XGBClassifier(
            n_estimators=220,
            max_depth=4,
            learning_rate=0.035,
            subsample=0.85,
            colsample_bytree=0.85,
            min_child_weight=20,
            n_jobs=-1,
            random_state=seed,
            eval_metric="mlogloss",
            tree_method="hist",
        )
    if name == "LightGBM":
        return LGBMClassifier(
            n_estimators=240,
            num_leaves=15,
            learning_rate=0.035,
            min_child_samples=35,
            subsample=0.85,
            colsample_bytree=0.85,
            class_weight="balanced",
            n_jobs=-1,
            random_state=seed,
            verbosity=-1,
        )
    if name == "CatBoost":
        return CatBoostClassifier(
            iterations=280,
            depth=5,
            learning_rate=0.04,
            auto_class_weights="Balanced",
            random_seed=seed,
            verbose=False,
            thread_count=-1,
            allow_writing_files=False,
        )
    raise ValueError(f"Unknown direction model: {name}")


def fit_classifier_balanced(clf, name: str, X: pd.DataFrame, y: np.ndarray):
    if name == "XGBoost":
        weights = compute_sample_weight(class_weight="balanced", y=y)
        clf.fit(X, y, sample_weight=weights)
    else:
        clf.fit(X, y)
    return clf


def predict_daily_trajectory(
    model_name: str,
    model,
    origin_features: pd.DataFrame,
    df: pd.DataFrame,
    origin_indices: np.ndarray,
    max_horizon: int,
) -> np.ndarray:
    """Predict price trajectory matrix of shape (n_origins, max_horizon) in BDT/kg."""
    n_origins = len(origin_indices)
    horizons = np.arange(1, max_horizon + 1, dtype=np.int64)
    rep_idx = np.repeat(origin_indices, max_horizon)
    rep_h = np.tile(horizons, n_origins)
    prices = df["Broiler_Price"].to_numpy(dtype=np.float64)
    origin_p = prices[rep_idx]

    if model_name == "Persistence":
        pred_pct = np.zeros(len(rep_idx), dtype=np.float64)
    else:
        X_traj = add_horizon_features(origin_features.iloc[rep_idx], df["Date"].to_numpy()[rep_idx], rep_h)
        pred_pct = predict_price_regressor(model, model_name, X_traj)

    pred_price = np.maximum(0.01, origin_p * (1.0 + pred_pct / 100.0))
    return pred_price.reshape(n_origins, max_horizon)


def compute_price_metrics(actual: np.ndarray, predicted: np.ndarray, origin_p: np.ndarray) -> dict[str, float]:
    actual_pct = 100.0 * (actual / origin_p - 1.0)
    pred_pct = 100.0 * (predicted / origin_p - 1.0)
    sign_acc = 100.0 * np.mean(np.sign(actual_pct) == np.sign(pred_pct))
    return {
        "MAE_BDT": float(mean_absolute_error(actual, predicted)),
        "RMSE_BDT": float(np.sqrt(mean_squared_error(actual, predicted))),
        "MAPE_pct": float(np.mean(np.abs((actual - predicted) / actual)) * 100.0),
        "R2": float(r2_score(actual, predicted)),
        "Origin_Sign_Accuracy_pct": float(sign_acc),
    }


def compute_direction_metrics(y_true: np.ndarray, y_pred: np.ndarray, probs: np.ndarray | None = None) -> dict[str, float]:
    out = {
        "Accuracy_pct": float(100.0 * accuracy_score(y_true, y_pred)),
        "Balanced_Accuracy_pct": float(100.0 * balanced_accuracy_score(y_true, y_pred)),
        "Macro_F1": float(f1_score(y_true, y_pred, labels=[0, 1, 2], average="macro", zero_division=0)),
        "Weighted_F1": float(f1_score(y_true, y_pred, labels=[0, 1, 2], average="weighted", zero_division=0)),
    }
    if probs is not None:
        clipped = np.clip(probs, 1e-6, 1.0)
        clipped = clipped / clipped.sum(axis=1, keepdims=True)
        out["Log_Loss"] = float(log_loss(y_true, clipped, labels=[0, 1, 2]))
    else:
        out["Log_Loss"] = float("nan")
    return out


def compute_oof_price_predictions(
    model_name: str,
    X_tr: pd.DataFrame,
    y_tr: np.ndarray,
    origin_features: pd.DataFrame,
    df: pd.DataFrame,
    rep_idx_tr: np.ndarray,
    rep_h_tr: np.ndarray,
    seed: int,
    n_blocks: int = 3,
) -> tuple[np.ndarray, np.ndarray]:
    """Time-blocked out-of-fold current and previous-day price predictions on train set."""
    if model_name == "Persistence":
        zeros = np.zeros(len(X_tr), dtype=np.float64)
        return zeros, zeros

    unique_origins = np.unique(rep_idx_tr)
    blocks = np.array_split(unique_origins, n_blocks)
    oof_curr = np.zeros(len(X_tr), dtype=np.float64)
    oof_prev = np.zeros(len(X_tr), dtype=np.float64)
    prev_h = rep_h_tr - 1
    need_prev = prev_h >= 1
    dates_arr = df["Date"].to_numpy()

    for block in blocks:
        val_mask = np.isin(rep_idx_tr, block)
        tr_mask = ~val_mask
        m = make_price_regressor(model_name, seed)
        fit_price_regressor(m, model_name, X_tr.iloc[tr_mask], y_tr[tr_mask], rep_h_tr[tr_mask])
        oof_curr[val_mask] = predict_price_regressor(m, model_name, X_tr.iloc[val_mask])

        val_prev_mask = val_mask & need_prev
        if np.any(val_prev_mask):
            X_prev_val = add_horizon_features(
                origin_features.iloc[rep_idx_tr[val_prev_mask]],
                dates_arr[rep_idx_tr[val_prev_mask]],
                prev_h[val_prev_mask],
            )
            oof_prev[val_prev_mask] = predict_price_regressor(m, model_name, X_prev_val)

    return oof_curr, oof_prev


def attach_expected_dod_features(
    X_panel: pd.DataFrame,
    origin_features: pd.DataFrame,
    df: pd.DataFrame,
    rep_idx: np.ndarray,
    rep_h: np.ndarray,
    price_model_name: str,
    price_model,
    cum_pct_override: np.ndarray | None = None,
    prev_pct_override: np.ndarray | None = None,
) -> pd.DataFrame:
    """Attach predicted cumulative & day-over-day price change signals for the direction classifier."""
    out = X_panel.copy()
    if cum_pct_override is not None:
        curr_pct = cum_pct_override
    else:
        curr_pct = predict_price_regressor(price_model, price_model_name, X_panel)

    prev_h = rep_h - 1
    need_prev = prev_h >= 1
    if prev_pct_override is not None:
        prev_pct = prev_pct_override
    else:
        prev_pct = np.zeros(len(X_panel), dtype=np.float64)
        if np.any(need_prev) and price_model_name != "Persistence":
            X_prev = add_horizon_features(
                origin_features.iloc[rep_idx[need_prev]],
                df["Date"].to_numpy()[rep_idx[need_prev]],
                prev_h[need_prev],
            )
            prev_pct[need_prev] = predict_price_regressor(price_model, price_model_name, X_prev)

    origin_p = df["Broiler_Price"].to_numpy(dtype=np.float64)[rep_idx]
    curr_p = np.maximum(0.01, origin_p * (1.0 + curr_pct / 100.0))
    prev_p = np.where(need_prev, np.maximum(0.01, origin_p * (1.0 + prev_pct / 100.0)), origin_p)
    dod_pct = 100.0 * (curr_p / prev_p - 1.0)

    out["expected_cum_pct"] = curr_pct
    out["expected_dod_pct"] = dod_pct
    out["expected_dod_abs_pct"] = np.abs(dod_pct)
    return out


def evaluate_direction_scope(
    scope_name: str,
    X_tr: pd.DataFrame,
    y_tr: np.ndarray,
    X_va: pd.DataFrame,
    y_va: np.ndarray,
    va_origin_p: np.ndarray,
    X_te: pd.DataFrame,
    y_te: np.ndarray,
    te_origin_p: np.ndarray,
    candidates: list[str],
    threshold_value: float,
    threshold_mode: str,
    seed: int,
    clf_scope_tag: str,
) -> tuple[str, dict, dict, list[dict], list[dict]]:
    majority_id = int(np.bincount(y_tr, minlength=3).argmax())
    val_rows, test_rows = [], []
    val_preds, test_preds = {}, {}

    for name in candidates:
        if name == "PersistenceMajority":
            vp_cls = np.full(len(y_va), majority_id, dtype=np.int64)
            tp_cls = np.full(len(y_te), majority_id, dtype=np.int64)
            vp_prob = tp_prob = None
        elif name == "PriceThresholdBaseline":
            if threshold_mode == "bdt":
                va_curr = va_origin_p * (1.0 + X_va["expected_cum_pct"].to_numpy() / 100.0)
                va_prev = va_curr / (1.0 + X_va["expected_dod_pct"].to_numpy() / 100.0)
                te_curr = te_origin_p * (1.0 + X_te["expected_cum_pct"].to_numpy() / 100.0)
                te_prev = te_curr / (1.0 + X_te["expected_dod_pct"].to_numpy() / 100.0)
                va_str = classify_dod_movement(va_prev, va_curr, threshold_value, "bdt")
                te_str = classify_dod_movement(te_prev, te_curr, threshold_value, "bdt")
            else:
                va_str = classify_dod_movement(
                    np.ones(len(X_va)), 1.0 + X_va["expected_dod_pct"].to_numpy() / 100.0, threshold_value, "pct"
                )
                te_str = classify_dod_movement(
                    np.ones(len(X_te)), 1.0 + X_te["expected_dod_pct"].to_numpy() / 100.0, threshold_value, "pct"
                )
            vp_cls = np.asarray([LABEL_TO_ID[s] for s in va_str], dtype=np.int64)
            tp_cls = np.asarray([LABEL_TO_ID[s] for s in te_str], dtype=np.int64)
            vp_prob = tp_prob = None
        else:
            clf = fit_classifier_balanced(make_direction_classifier(name, seed, scope=clf_scope_tag), name, X_tr, y_tr)
            vp_prob = np.asarray(clf.predict_proba(X_va), dtype=np.float64)
            tp_prob = np.asarray(clf.predict_proba(X_te), dtype=np.float64)
            vp_cls = np.argmax(vp_prob, axis=1)
            tp_cls = np.argmax(tp_prob, axis=1)

        val_preds[name] = (vp_cls, vp_prob)
        test_preds[name] = (tp_cls, tp_prob)
        vm = compute_direction_metrics(y_va, vp_cls, vp_prob)
        val_rows.append({"Model": name, "Scope": scope_name, **vm})
        print(
            f"  [{scope_name:17s}] {name:22s} | Val MacroF1={vm['Macro_F1']:.3f} | "
            f"BalAcc={vm['Balanced_Accuracy_pct']:.1f}% | Acc={vm['Accuracy_pct']:.1f}%"
        )

    winner = str(pd.DataFrame(val_rows).sort_values(["Macro_F1", "Balanced_Accuracy_pct"], ascending=False).iloc[0]["Model"])
    for name in candidates:
        tp_cls, tp_prob = test_preds[name]
        tm = compute_direction_metrics(y_te, tp_cls, tp_prob)
        test_rows.append({"Model": name, "Scope": scope_name, "Selected_on_validation": name == winner, **tm})
    return winner, val_preds, test_preds, val_rows, test_rows


def build_predict_script(out_dir: Path) -> None:
    code = '''"""Standalone year-round price & day-over-day calendar inference for AgriMind."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from features import (
    DIRECTION_LABELS,
    add_horizon_features,
    classify_dod_movement,
    direction_to_color,
    make_origin_features,
)

ROOT = Path(__file__).resolve().parent


def _interpolate_residual_quantiles(meta: dict, horizons: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    buckets = meta["validation_residual_range_pct"]
    ks = sorted(int(k) for k in buckets)
    qlo_vals = [buckets[str(k)][0] for k in ks]
    qhi_vals = [buckets[str(k)][1] for k in ks]
    return np.interp(horizons, ks, qlo_vals), np.interp(horizons, ks, qhi_vals)


def forecast_calendar(
    history: pd.DataFrame,
    days: int = 365,
    threshold_value: float | None = None,
    threshold_mode: str | None = None,
    use_price_threshold_only: bool = False,
) -> dict:
    """Forecast daily broiler prices and Green/Red/Yellow day-over-day states for `days` ahead."""
    meta = json.loads((ROOT / "metadata.json").read_text(encoding="utf-8"))
    if days < 1 or days > meta["max_horizon_days"]:
        raise ValueError(f"days must be between 1 and {meta['max_horizon_days']}.")

    df = history[["Date", "Broiler_Price"]].copy()
    df["Date"] = pd.to_datetime(df["Date"], errors="raise").dt.normalize()
    df["Broiler_Price"] = pd.to_numeric(df["Broiler_Price"], errors="raise")
    df = df.sort_values("Date").reset_index(drop=True)

    min_rows = meta["min_history_days"]
    if (
        len(df) < min_rows
        or df["Date"].isna().any()
        or df["Date"].duplicated().any()
        or not df["Date"].diff().dropna().eq(pd.Timedelta(days=1)).all()
        or not np.isfinite(df["Broiler_Price"]).all()
        or (df["Broiler_Price"] <= 0).any()
    ):
        raise ValueError(
            f"Provide at least {min_rows} continuous, positive, daily price observations for one market and price type."
        )

    origin_feats = make_origin_features(df).iloc[[-1]]
    origin_date = df["Date"].iloc[-1]
    origin_price = float(df["Broiler_Price"].iloc[-1])

    horizons = np.arange(1, days + 1, dtype=np.int64)
    rep_feats = pd.concat([origin_feats] * days, ignore_index=True)
    rep_dates = np.repeat(df["Date"].to_numpy()[-1:], days)
    X_full = add_horizon_features(rep_feats, rep_dates, horizons)

    price_model_name = meta["price_winner"]
    if price_model_name == "Persistence":
        pred_cum_pct = np.zeros(days, dtype=np.float64)
    else:
        price_model = joblib.load(ROOT / meta["price_model_file"])
        pred_cum_pct = np.asarray(price_model.predict(X_full[meta["price_feature_columns"]]), dtype=np.float64)

    pred_prices = np.maximum(0.01, origin_price * (1.0 + pred_cum_pct / 100.0))
    prev_prices = np.concatenate(([origin_price], pred_prices[:-1]))
    dod_change_bdt = pred_prices - prev_prices
    dod_change_pct = 100.0 * (pred_prices / prev_prices - 1.0)

    eff_mode = threshold_mode or meta["dod_threshold_mode"]
    eff_value = float(meta["dod_threshold_value"] if threshold_value is None else threshold_value)
    price_derived_dir = classify_dod_movement(
        prev_prices, pred_prices, threshold_value=eff_value, threshold_mode=eff_mode
    )

    X_dir_pool = X_full.copy()
    X_dir_pool["expected_cum_pct"] = pred_cum_pct
    X_dir_pool["expected_dod_pct"] = dod_change_pct
    X_dir_pool["expected_dod_abs_pct"] = np.abs(dod_change_pct)

    nextday_winner = meta["nextday_direction_winner"]
    cal_winner = meta["calendar_direction_winner"]
    use_threshold_override = use_price_threshold_only or threshold_value is not None or threshold_mode is not None

    probs = np.zeros((days, len(DIRECTION_LABELS)), dtype=np.float64)
    clf_dir = np.empty(days, dtype=object)
    sources = np.empty(days, dtype=object)

    # Day 1 (Next-Day Specialist)
    if not use_threshold_override and nextday_winner not in ("PriceThresholdBaseline", "PersistenceMajority"):
        nd_model = joblib.load(ROOT / meta["nextday_direction_model_file"])
        nd_probs = np.asarray(nd_model.predict_proba(X_dir_pool.iloc[[0]][meta["nextday_direction_feature_columns"]]), dtype=np.float64)
        probs[0] = nd_probs[0]
        clf_dir[0] = DIRECTION_LABELS[int(np.argmax(nd_probs[0]))]
        sources[0] = f"nextday_classifier:{nextday_winner}"
    else:
        clf_dir[0] = price_derived_dir[0]
        probs[0, DIRECTION_LABELS.index(clf_dir[0])] = 1.0
        sources[0] = "price_threshold"

    # Days 2..N (Year-Round Calendar Specialist)
    if days > 1:
        if not use_threshold_override and cal_winner not in ("PriceThresholdBaseline", "PersistenceMajority"):
            cal_model = joblib.load(ROOT / meta["calendar_direction_model_file"])
            cal_probs = np.asarray(
                cal_model.predict_proba(X_dir_pool.iloc[1:][meta["calendar_direction_feature_columns"]]), dtype=np.float64
            )
            probs[1:] = cal_probs
            for idx in range(1, days):
                clf_dir[idx] = DIRECTION_LABELS[int(np.argmax(probs[idx]))]
                sources[idx] = f"calendar_classifier:{cal_winner}"
        else:
            for idx in range(1, days):
                clf_dir[idx] = price_derived_dir[idx]
                probs[idx, DIRECTION_LABELS.index(clf_dir[idx])] = 1.0
                sources[idx] = "price_threshold"

    final_dir = price_derived_dir if use_threshold_override else clf_dir
    qlo, qhi = _interpolate_residual_quantiles(meta, horizons)
    lows = np.maximum(0.01, origin_price * (1.0 + (pred_cum_pct + np.minimum(0.0, qlo)) / 100.0))
    highs = np.maximum(pred_prices, origin_price * (1.0 + (pred_cum_pct + np.maximum(0.0, qhi)) / 100.0))

    target_dates = pd.DatetimeIndex([origin_date + pd.Timedelta(days=int(h)) for h in horizons])
    forecasts = []
    for i, h in enumerate(horizons):
        d = target_dates[i]
        d_dir = str(final_dir[i])
        p_dir = str(price_derived_dir[i])
        forecasts.append(
            {
                "horizon_days": int(h),
                "date": str(d.date()),
                "year": int(d.year),
                "month": int(d.month),
                "day": int(d.day),
                "day_of_week": d.day_name(),
                "predicted_price": round(float(pred_prices[i]), 2),
                "prev_day_price": round(float(prev_prices[i]), 2),
                "dod_change_bdt": round(float(dod_change_bdt[i]), 2),
                "dod_change_pct": round(float(dod_change_pct[i]), 3),
                "direction": d_dir,
                "calendar_color": direction_to_color(d_dir),
                "direction_source": "price_threshold" if use_threshold_override else str(sources[i]),
                "price_derived_direction": p_dir,
                "price_derived_color": direction_to_color(p_dir),
                "probabilities": {lbl: round(float(probs[i, j]), 4) for j, lbl in enumerate(DIRECTION_LABELS)},
                "approx_range_low": round(float(lows[i]), 2),
                "approx_range_high": round(float(highs[i]), 2),
            }
        )

    return {
        "model_name": meta["model_name"],
        "source_mode": meta["data_mode"],
        "price_type": meta["price_type"],
        "origin_date": str(origin_date.date()),
        "origin_price": round(origin_price, 2),
        "currency": meta["currency"],
        "unit": meta["unit"],
        "forecast_days": int(days),
        "price_model": price_model_name,
        "nextday_direction_model": nextday_winner,
        "calendar_direction_model": cal_winner,
        "dod_threshold_mode": eff_mode,
        "dod_threshold_value": eff_value,
        "color_legend": {"Increasing": "green", "Decreasing": "red", "Unchanged": "yellow"},
        "warning": meta["warning"],
        "forecasts": forecasts,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Run AgriMind year-round broiler price calendar forecast.")
    parser.add_argument("history_csv", type=Path)
    parser.add_argument("--days", type=int, default=365)
    parser.add_argument("--month", type=str, default=None, help="Optional YYYY-MM filter for monthly calendar preview.")
    parser.add_argument("--threshold-pct", type=float, default=None, help="Override day-over-day %% tolerance.")
    parser.add_argument("--threshold-bdt", type=float, default=None, help="Override day-over-day BDT/kg tolerance.")
    parser.add_argument("--price-threshold-only", action="store_true")
    args = parser.parse_args()

    if args.threshold_pct is not None and args.threshold_bdt is not None:
        raise ValueError("Specify at most one of --threshold-pct or --threshold-bdt.")

    t_mode = "pct" if args.threshold_pct is not None else ("bdt" if args.threshold_bdt is not None else None)
    t_val = args.threshold_pct if args.threshold_pct is not None else args.threshold_bdt

    result = forecast_calendar(
        pd.read_csv(args.history_csv),
        days=args.days,
        threshold_value=t_val,
        threshold_mode=t_mode,
        use_price_threshold_only=args.price_threshold_only,
    )
    if args.month:
        result["forecasts"] = [row for row in result["forecasts"] if row["date"].startswith(args.month)]
        result["filtered_month"] = args.month
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
'''
    (out_dir / "predict.py").write_text(code, encoding="utf-8")


def main() -> None:
    args = parse_args()
    np.random.seed(args.seed)
    out = args.out_dir
    out.mkdir(parents=True, exist_ok=True)

    df = load_and_audit_dataset(args.csv, args.data_mode, args.price_type, args.max_horizon)
    origin_features = make_origin_features(df)

    valid_mask = origin_features.notna().all(axis=1).to_numpy().copy()
    valid_mask[len(df) - args.max_horizon :] = False
    origins = np.flatnonzero(valid_mask)
    origin_dates = df["Date"].iloc[origins].reset_index(drop=True)
    end_dates = origin_dates + pd.to_timedelta(args.max_horizon, unit="D")

    val_start = df["Date"].iloc[int(len(df) * 0.70)]
    test_start = df["Date"].iloc[int(len(df) * 0.85)]

    tr_idx = origins[(end_dates < val_start).to_numpy()]
    va_idx = origins[((origin_dates >= val_start) & (end_dates < test_start)).to_numpy()]
    te_idx = origins[(origin_dates >= test_start).to_numpy()]

    assert min(len(tr_idx), len(va_idx), len(te_idx)) >= 60, "Insufficient split size after 365-day embargo."
    assert df["Date"].iloc[tr_idx].max() + pd.Timedelta(days=args.max_horizon) < df["Date"].iloc[va_idx].min()
    assert df["Date"].iloc[va_idx].max() + pd.Timedelta(days=args.max_horizon) < df["Date"].iloc[te_idx].min()

    for label, ix in [("Train", tr_idx), ("Validation", va_idx), ("Test", te_idx)]:
        print(f"  {label:10s}: {len(ix):4d} origins | {df['Date'].iloc[ix[0]].date()} to {df['Date'].iloc[ix[-1]].date()}")

    # Build multi-horizon training, validation, and test panels
    X_tr_p, y_tr_pct, _, rep_idx_tr, rep_h_tr = build_panel(
        origin_features, df, tr_idx, TRAIN_HORIZONS, args.dod_threshold_value, args.dod_threshold_mode
    )
    X_va_p, y_va_pct, _, rep_idx_va, rep_h_va = build_panel(
        origin_features, df, va_idx, EVAL_HORIZONS, args.dod_threshold_value, args.dod_threshold_mode
    )
    X_te_p, _, _, rep_idx_te, rep_h_te = build_panel(
        origin_features, df, te_idx, EVAL_HORIZONS, args.dod_threshold_value, args.dod_threshold_mode
    )

    prices = df["Broiler_Price"].to_numpy(dtype=np.float64)
    va_origin_p = prices[rep_idx_va]
    te_origin_p = prices[rep_idx_te]
    va_actual_p = prices[rep_idx_va + rep_h_va]
    te_actual_p = prices[rep_idx_te + rep_h_te]

    # Track A: Year-Round Price Regression Models
    price_candidates = ["Persistence", "SeasonalRidge", "RandomForest", "ExtraTrees", "HistGradientBoosting", "CatBoost"]
    if HAS_XGBOOST:
        price_candidates.append("XGBoost")
    if HAS_LIGHTGBM:
        price_candidates.append("LightGBM")

    fitted_price_models = {}
    fitted_price_cols = {}
    val_price_rows = []
    val_price_preds = {}
    test_price_preds = {}

    print("\n--- Training & Evaluating Year-Round Price Models ---")
    for name in price_candidates:
        if name == "Persistence":
            vp = np.zeros(len(X_va_p), dtype=np.float64)
            tp = np.zeros(len(X_te_p), dtype=np.float64)
            model, cols = None, []
        else:
            model = make_price_regressor(name, args.seed)
            model, cols = fit_price_regressor(model, name, X_tr_p, y_tr_pct, rep_h_tr)
            vp = predict_price_regressor(model, name, X_va_p)
            tp = predict_price_regressor(model, name, X_te_p)

        fitted_price_models[name] = model
        fitted_price_cols[name] = cols
        val_price_preds[name] = vp
        test_price_preds[name] = tp

        pred_va_p = np.maximum(0.01, va_origin_p * (1.0 + vp / 100.0))
        for h in EVAL_HORIZONS:
            hm = rep_h_va == h
            val_price_rows.append(
                {"Model": name, "Horizon_days": h, **compute_price_metrics(va_actual_p[hm], pred_va_p[hm], va_origin_p[hm])}
            )
        val_price_rows.append(
            {"Model": name, "Horizon_days": "Overall", **compute_price_metrics(va_actual_p, pred_va_p, va_origin_p)}
        )
        print(f"  Price model {name:20s} | Val Overall MAE = {val_price_rows[-1]['MAE_BDT']:.3f} BDT/kg")

    val_price_df = pd.DataFrame(val_price_rows)
    overall_val_price = val_price_df[val_price_df["Horizon_days"] == "Overall"].sort_values(["MAE_BDT", "RMSE_BDT"])
    price_winner = str(overall_val_price.iloc[0]["Model"])
    print(f"Selected Price Winner (by Validation Overall MAE): {price_winner}")

    test_price_rows = []
    for name in price_candidates:
        pred_te_p = np.maximum(0.01, te_origin_p * (1.0 + test_price_preds[name] / 100.0))
        for h in EVAL_HORIZONS:
            hm = rep_h_te == h
            test_price_rows.append(
                {
                    "Model": name,
                    "Horizon_days": h,
                    "Selected_on_validation": name == price_winner,
                    **compute_price_metrics(te_actual_p[hm], pred_te_p[hm], te_origin_p[hm]),
                }
            )
        test_price_rows.append(
            {
                "Model": name,
                "Horizon_days": "Overall",
                "Selected_on_validation": name == price_winner,
                **compute_price_metrics(te_actual_p, pred_te_p, te_origin_p),
            }
        )
    test_price_df = pd.DataFrame(test_price_rows)

    va_stride = va_idx[::14]
    te_stride = te_idx[::14]
    traj_va_actual = np.asarray([prices[i + 1 : i + args.max_horizon + 1] for i in va_stride])
    traj_te_actual = np.asarray([prices[i + 1 : i + args.max_horizon + 1] for i in te_stride])
    traj_va_pred = predict_daily_trajectory(price_winner, fitted_price_models[price_winner], origin_features, df, va_stride, args.max_horizon)
    traj_te_pred = predict_daily_trajectory(price_winner, fitted_price_models[price_winner], origin_features, df, te_stride, args.max_horizon)
    print(
        f"Full 365-day trajectory ({price_winner}): "
        f"Val MAE={mean_absolute_error(traj_va_actual.ravel(), traj_va_pred.ravel()):.3f} BDT/kg | "
        f"Test MAE={mean_absolute_error(traj_te_actual.ravel(), traj_te_pred.ravel()):.3f} BDT/kg"
    )

    winner_va_pred = val_price_preds[price_winner]
    residual_ranges = {}
    for b in RESIDUAL_BUCKET_EDGES:
        nearest_h = min(EVAL_HORIZONS, key=lambda eh: abs(eh - b))
        bm = rep_h_va == nearest_h
        res = y_va_pct[bm] - winner_va_pred[bm]
        residual_ranges[str(b)] = [float(x) for x in np.quantile(res, [0.10, 0.90])]

    # Track B: Day-Over-Day Movement Classification (Next-Day 1d + Calendar 2..365d Specialists)
    print("\n--- Training & Evaluating Day-Over-Day Movement Classifiers ---")
    dir_candidates = [
        "PersistenceMajority",
        "PriceThresholdBaseline",
        "LogisticRegression",
        "RandomForest",
        "ExtraTrees",
        "HistGradientBoosting",
        "CatBoost",
    ]
    if HAS_XGBOOST:
        dir_candidates.append("XGBoost")
    if HAS_LIGHTGBM:
        dir_candidates.append("LightGBM")

    # Scope 1: Next-Day (h=1)
    X_tr_1, y_tr_1_pct, y_tr_1_dir, r1_tr, h1_tr = build_panel(
        origin_features, df, tr_idx, [1], args.dod_threshold_value, args.dod_threshold_mode
    )
    X_va_1, _, y_va_1_dir, r1_va, h1_va = build_panel(
        origin_features, df, va_idx, [1], args.dod_threshold_value, args.dod_threshold_mode
    )
    X_te_1, _, y_te_1_dir, r1_te, h1_te = build_panel(
        origin_features, df, te_idx, [1], args.dod_threshold_value, args.dod_threshold_mode
    )
    oof1_curr, oof1_prev = compute_oof_price_predictions(
        price_winner, X_tr_1, y_tr_1_pct, origin_features, df, r1_tr, h1_tr, args.seed
    )
    X_tr_1d = attach_expected_dod_features(
        X_tr_1, origin_features, df, r1_tr, h1_tr, price_winner, fitted_price_models[price_winner], oof1_curr, oof1_prev
    )
    X_va_1d = attach_expected_dod_features(X_va_1, origin_features, df, r1_va, h1_va, price_winner, fitted_price_models[price_winner])
    X_te_1d = attach_expected_dod_features(X_te_1, origin_features, df, r1_te, h1_te, price_winner, fitted_price_models[price_winner])
    nextday_cols = list(X_tr_1d.columns)

    nextday_winner, _, nd_test_preds, nd_val_rows, nd_test_rows = evaluate_direction_scope(
        "NextDay_1d",
        X_tr_1d[nextday_cols],
        y_tr_1_dir,
        X_va_1d[nextday_cols],
        y_va_1_dir,
        prices[r1_va],
        X_te_1d[nextday_cols],
        y_te_1_dir,
        prices[r1_te],
        dir_candidates,
        args.dod_threshold_value,
        args.dod_threshold_mode,
        args.seed,
        "nextday",
    )
    print(f"Selected Next-Day (1d) Direction Winner: {nextday_winner}")

    # Scope 2: Year-Round Calendar (h >= 2)
    cal_eval_h = [h for h in EVAL_HORIZONS if h >= 2]
    X_tr_c, y_tr_c_pct, y_tr_c_dir, rc_tr, hc_tr = build_panel(
        origin_features, df, tr_idx, CALENDAR_TRAIN_HORIZONS, args.dod_threshold_value, args.dod_threshold_mode
    )
    X_va_c, _, y_va_c_dir, rc_va, hc_va = build_panel(
        origin_features, df, va_idx, cal_eval_h, args.dod_threshold_value, args.dod_threshold_mode
    )
    X_te_c, _, y_te_c_dir, rc_te, hc_te = build_panel(
        origin_features, df, te_idx, cal_eval_h, args.dod_threshold_value, args.dod_threshold_mode
    )
    oofc_curr, oofc_prev = compute_oof_price_predictions(
        price_winner, X_tr_c, y_tr_c_pct, origin_features, df, rc_tr, hc_tr, args.seed
    )
    X_tr_cd = attach_expected_dod_features(
        X_tr_c, origin_features, df, rc_tr, hc_tr, price_winner, fitted_price_models[price_winner], oofc_curr, oofc_prev
    )
    X_va_cd = attach_expected_dod_features(X_va_c, origin_features, df, rc_va, hc_va, price_winner, fitted_price_models[price_winner])
    X_te_cd = attach_expected_dod_features(X_te_c, origin_features, df, rc_te, hc_te, price_winner, fitted_price_models[price_winner])

    cal_winner, _, cal_test_preds, cal_val_rows, cal_test_rows = evaluate_direction_scope(
        "Calendar_MultiDay",
        X_tr_cd[CALENDAR_DIR_BASE_COLS],
        y_tr_c_dir,
        X_va_cd[CALENDAR_DIR_BASE_COLS],
        y_va_c_dir,
        prices[rc_va],
        X_te_cd[CALENDAR_DIR_BASE_COLS],
        y_te_c_dir,
        prices[rc_te],
        dir_candidates,
        args.dod_threshold_value,
        args.dod_threshold_mode,
        args.seed,
        "calendar",
    )
    print(f"Selected Calendar (2..365d) Direction Winner: {cal_winner}")

    val_dir_df = pd.DataFrame(nd_val_rows + cal_val_rows)
    test_dir_df = pd.DataFrame(nd_test_rows + cal_test_rows)

    val_price_df.to_csv(out / "validation_metrics.csv", index=False)
    test_price_df.to_csv(out / "test_metrics.csv", index=False)
    val_dir_df.to_csv(out / "direction_validation_metrics.csv", index=False)
    test_dir_df.to_csv(out / "direction_test_metrics.csv", index=False)

    # Assemble held-out predictions across all EVAL_HORIZONS using the two direction winners
    te_winner_pct = test_price_preds[price_winner]
    te_winner_price = np.maximum(0.01, te_origin_p * (1.0 + te_winner_pct / 100.0))
    te_actual_dir_str = classify_dod_movement(
        prices[rep_idx_te + rep_h_te - 1], te_actual_p, args.dod_threshold_value, args.dod_threshold_mode
    )

    nd_te_cls, _ = nd_test_preds[nextday_winner]
    cal_te_cls, _ = cal_test_preds[cal_winner]
    pred_dir_all = np.empty(len(rep_h_te), dtype=object)
    pred_dir_all[rep_h_te == 1] = [ID_TO_LABEL[i] for i in nd_te_cls]
    pred_dir_all[rep_h_te >= 2] = [ID_TO_LABEL[i] for i in cal_te_cls]

    heldout_df = pd.DataFrame(
        {
            "origin_date": df["Date"].iloc[rep_idx_te].dt.strftime("%Y-%m-%d").to_numpy(),
            "target_date": (df["Date"].iloc[rep_idx_te] + pd.to_timedelta(rep_h_te, unit="D")).dt.strftime("%Y-%m-%d").to_numpy(),
            "horizon_days": rep_h_te,
            "origin_price": np.round(te_origin_p, 2),
            "prev_day_actual_price": np.round(prices[rep_idx_te + rep_h_te - 1], 2),
            "actual_price": np.round(te_actual_p, 2),
            "predicted_price": np.round(te_winner_price, 2),
            "actual_dod_direction": te_actual_dir_str,
            "actual_calendar_color": [direction_to_color(s) for s in te_actual_dir_str],
            "predicted_dod_direction": pred_dir_all,
            "predicted_calendar_color": [direction_to_color(s) for s in pred_dir_all],
        }
    )
    heldout_df.to_csv(out / "heldout_predictions.csv", index=False)

    # Diagnostic Plots
    fig, ax = plt.subplots(figsize=(14, 4))
    ax.plot(df["Date"], df["Broiler_Price"], lw=1.0)
    ax.set_title(f"Bangladesh Broiler Market Price History ({args.data_mode.upper()})")
    ax.set_ylabel("BDT/kg")
    ax.grid(alpha=0.25)
    fig.tight_layout()
    fig.savefig(out / "01_price_history.png", dpi=150)
    plt.close(fig)

    plot_df = test_price_df[test_price_df["Horizon_days"] != "Overall"].copy()
    plot_df["Horizon_days"] = plot_df["Horizon_days"].astype(int)
    fig, ax = plt.subplots(figsize=(13, 4.5))
    plot_df.pivot(index="Horizon_days", columns="Model", values="MAE_BDT").plot.bar(ax=ax)
    ax.set_ylabel("Test MAE (BDT/kg) — lower is better")
    ax.set_title("Held-out Price Model Comparison Across Year-Round Horizons")
    ax.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(out / "02_model_comparison.png", dpi=150)
    plt.close(fig)

    fig, axes = plt.subplots(2, 2, figsize=(15, 8))
    for ax, h in zip(axes.flat, [1, 7, 30, 365]):
        sub = heldout_df[heldout_df["horizon_days"] == h]
        dt = pd.to_datetime(sub["target_date"])
        ax.plot(dt, sub["actual_price"], label="Actual", lw=1.2)
        ax.plot(dt, sub["predicted_price"], label=f"Predicted ({price_winner})", lw=1.1)
        ax.set_title(f"{h}-Day Horizon | {price_winner}")
        ax.set_ylabel("BDT/kg")
        ax.tick_params(axis="x", rotation=20)
        ax.legend()
        ax.grid(alpha=0.25)
    fig.tight_layout()
    fig.savefig(out / "03_actual_vs_predicted.png", dpi=150)
    plt.close(fig)

    fig, axes = plt.subplots(1, 2, figsize=(11, 4.5))
    for ax, (title, y_t, y_p, w_name) in zip(
        axes,
        [
            ("Next-Day (1d) DoD Direction", y_te_1_dir, nd_te_cls, nextday_winner),
            ("Calendar (2..365d) DoD Direction", y_te_c_dir, cal_te_cls, cal_winner),
        ],
    ):
        cm = confusion_matrix(y_t, y_p, labels=[0, 1, 2])
        ax.imshow(cm, cmap="Blues")
        ax.set_xticks(range(3), DIRECTION_LABELS, rotation=20)
        ax.set_yticks(range(3), DIRECTION_LABELS)
        ax.set_title(f"{title}\n({w_name})")
        ax.set_xlabel("Predicted")
        ax.set_ylabel("Actual")
        for i in range(3):
            for j in range(3):
                ax.text(j, i, str(cm[i, j]), ha="center", va="center", color="white" if cm[i, j] > cm.max() / 2 else "black")
    fig.tight_layout()
    fig.savefig(out / "04_direction_confusion.png", dpi=150)
    plt.close(fig)

    # Refit Winners on All Matured Data for Deployment Export
    print("\n--- Refitting Selected Winners on All Matured Data ---")
    all_valid_origins = np.flatnonzero(origin_features.notna().all(axis=1).to_numpy().copy())
    all_matured_origins = all_valid_origins[all_valid_origins < len(df) - 1]
    X_all_p, y_all_pct, _, rep_idx_all, rep_h_all = build_panel(
        origin_features, df, all_matured_origins, TRAIN_HORIZONS, args.dod_threshold_value, args.dod_threshold_mode
    )

    price_model_file = None
    if price_winner != "Persistence":
        final_price_model = make_price_regressor(price_winner, args.seed)
        _, price_cols = fit_price_regressor(final_price_model, price_winner, X_all_p, y_all_pct, rep_h_all)
        price_model_file = f"price_model_{price_winner}.joblib"
        joblib.dump(final_price_model, out / price_model_file)
    else:
        final_price_model = None
        price_cols = []

    nextday_model_file = None
    if nextday_winner not in ("PersistenceMajority", "PriceThresholdBaseline"):
        X_all_1, y_all_1_pct, y_all_1_dir, r1_all, h1_all = build_panel(
            origin_features, df, all_matured_origins, [1], args.dod_threshold_value, args.dod_threshold_mode
        )
        oof1_all_c, oof1_all_p = compute_oof_price_predictions(
            price_winner, X_all_1, y_all_1_pct, origin_features, df, r1_all, h1_all, args.seed
        )
        X_all_1d = attach_expected_dod_features(
            X_all_1, origin_features, df, r1_all, h1_all, price_winner, final_price_model, oof1_all_c, oof1_all_p
        )
        final_nd_model = fit_classifier_balanced(
            make_direction_classifier(nextday_winner, args.seed, scope="nextday"), nextday_winner, X_all_1d[nextday_cols], y_all_1_dir
        )
        nextday_model_file = f"direction_nextday_{nextday_winner}.joblib"
        joblib.dump(final_nd_model, out / nextday_model_file)

    cal_model_file = None
    if cal_winner not in ("PersistenceMajority", "PriceThresholdBaseline"):
        cal_origins = all_valid_origins[all_valid_origins < len(df) - 2]
        X_all_c, y_all_c_pct, y_all_c_dir, rc_all, hc_all = build_panel(
            origin_features, df, cal_origins, CALENDAR_TRAIN_HORIZONS, args.dod_threshold_value, args.dod_threshold_mode
        )
        oofc_all_c, oofc_all_p = compute_oof_price_predictions(
            price_winner, X_all_c, y_all_c_pct, origin_features, df, rc_all, hc_all, args.seed
        )
        X_all_cd = attach_expected_dod_features(
            X_all_c, origin_features, df, rc_all, hc_all, price_winner, final_price_model, oofc_all_c, oofc_all_p
        )
        final_cal_model = fit_classifier_balanced(
            make_direction_classifier(cal_winner, args.seed, scope="calendar"), cal_winner, X_all_cd[CALENDAR_DIR_BASE_COLS], y_all_c_dir
        )
        cal_model_file = f"direction_calendar_{cal_winner}.joblib"
        joblib.dump(final_cal_model, out / cal_model_file)

    shutil.copy2(Path(__file__).resolve().parent / "features.py", out / "features.py")
    build_predict_script(out)

    pkgs = (
        ["numpy", "pandas", "scikit-learn", "joblib", "catboost"]
        + (["xgboost"] if HAS_XGBOOST else [])
        + (["lightgbm"] if HAS_LIGHTGBM else [])
    )
    metadata = {
        "model_name": "AgriMind Market Intelligence V3 (Year-Round Daily & Calendar DoD)",
        "data_mode": args.data_mode,
        "price_type": args.price_type,
        "currency": "BDT",
        "unit": "kg",
        "max_horizon_days": args.max_horizon,
        "min_history_days": MIN_HISTORY_DAYS,
        "train_horizons": TRAIN_HORIZONS,
        "eval_horizons": EVAL_HORIZONS,
        "dod_threshold_mode": args.dod_threshold_mode,
        "dod_threshold_value": args.dod_threshold_value,
        "calendar_color_legend": {"Increasing": "green", "Decreasing": "red", "Unchanged": "yellow"},
        "price_winner": price_winner,
        "nextday_direction_winner": nextday_winner,
        "calendar_direction_winner": cal_winner,
        "price_model_file": price_model_file,
        "nextday_direction_model_file": nextday_model_file,
        "calendar_direction_model_file": cal_model_file,
        "price_feature_columns": price_cols,
        "nextday_direction_feature_columns": nextday_cols,
        "calendar_direction_feature_columns": CALENDAR_DIR_BASE_COLS,
        "validation_residual_range_pct": residual_ranges,
        "last_observation_date": str(df["Date"].max().date()),
        "input_rows": len(df),
        "versions": {p: importlib.metadata.version(p) for p in pkgs},
        "evaluation_note": (
            "Test metrics reflect pre-refit models trained strictly before the validation embargo. "
            "Refit artifacts use all matured observations. Residual ranges are approximate 10th-90th validation quantiles."
        ),
        "warning": (
            "Simulated-only experiment; do not use as observed Bangladesh market data or for real selling decisions."
            if args.data_mode == "simulated"
            else "Forecast uncertainty remains; confirm current market data and price type."
        ),
    }
    (out / "metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    # Smoke test predict.py on tail of dataset (full 365-day year-round forecast)
    example_csv = out / "example_history.csv"
    df.tail(180).to_csv(example_csv, index=False)
    pred_json = subprocess.check_output([sys.executable, str(out / "predict.py"), str(example_csv), "--days", str(args.max_horizon)], text=True)
    forecast = json.loads(pred_json)
    (out / "latest_forecast_365d.json").write_text(json.dumps(forecast, indent=2), encoding="utf-8")
    forecast_df = pd.DataFrame(forecast["forecasts"])
    forecast_df.to_csv(out / "latest_forecast_365d.csv", index=False)

    # Plot 365-day calendar forecast
    fig, ax = plt.subplots(figsize=(14, 5))
    hist = df.tail(90)
    ax.plot(hist["Date"], hist["Broiler_Price"], label="Recent History", color="#2563eb", lw=2)
    fd = pd.to_datetime(forecast_df["date"])
    ax.plot(fd, forecast_df["predicted_price"], label=f"365-Day Forecast ({price_winner})", color="#0f766e", lw=1.6)
    ax.fill_between(fd, forecast_df["approx_range_low"], forecast_df["approx_range_high"], color="#0f766e", alpha=0.15, label="Approx. 10-90% residual band")
    color_map = {"green": "#16a34a", "red": "#dc2626", "yellow": "#eab308"}
    ax.scatter(fd, forecast_df["predicted_price"], c=forecast_df["calendar_color"].map(color_map), s=10, zorder=5, label="DoD Color (Green/Red/Yellow)")
    ax.axvline(df["Date"].iloc[-1], color="gray", ls=":")
    ax.set_title(f"AgriMind Year-Round 365-Day Forecast & Calendar States ({args.data_mode.upper()})")
    ax.set_ylabel("BDT/kg")
    ax.grid(alpha=0.25)
    ax.legend()
    fig.tight_layout()
    fig.savefig(out / "05_latest_forecast_365d.png", dpi=160)
    plt.close(fig)

    readme = (
        f"AgriMind Market Intelligence V3 (Year-Round Daily & Calendar DoD)\n"
        f"Data mode: {args.data_mode}\n"
        f"Price type: {args.price_type}\n"
        f"Selected price model: {price_winner}\n"
        f"Selected next-day (1d) direction model: {nextday_winner}\n"
        f"Selected calendar (2..365d) direction model: {cal_winner}\n"
        f"Day-over-day threshold: +/-{args.dod_threshold_value} ({args.dod_threshold_mode})\n"
        f"Calendar legend: Increasing=green | Decreasing=red | Unchanged=yellow\n\n"
        f"WARNING: {metadata['warning']}\n"
        f"For inference (full 365-day calendar): python predict.py example_history.csv --days 365\n"
        f"For a specific month: python predict.py example_history.csv --month 2027-01\n"
        f"Override tolerance: python predict.py example_history.csv --threshold-pct 1.0\n"
    )
    (out / "README.txt").write_text(readme, encoding="utf-8")

    color_counts = forecast_df["calendar_color"].value_counts().to_dict()
    print(f"\n365-day forecast calendar color distribution: {color_counts}")
    print(f"All artifacts saved to: {out.resolve()}")
    if not args.no_zip:
        zip_path = shutil.make_archive(args.zip_name, "zip", root_dir=out)
        print(f"Results archive created: {zip_path}")


if __name__ == "__main__":
    main()