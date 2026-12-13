"""Scale-invariant feature engineering and day-over-day movement helpers for AgriMind."""

from __future__ import annotations

import numpy as np
import pandas as pd

DIRECTION_LABELS = ("Decreasing", "Unchanged", "Increasing")
DIRECTION_TO_COLOR = {
    "Increasing": "green",
    "Decreasing": "red",
    "Unchanged": "yellow",
}

SEASONAL_RIDGE_COLS = [
    "horizon_days",
    "log_horizon",
    "sqrt_horizon",
    "seasonal_sin_diff",
    "seasonal_cos_diff",
    "halfyear_sin_diff",
    "halfyear_cos_diff",
    "target_day_sin",
    "target_day_cos",
    "target_halfyear_sin",
    "target_halfyear_cos",
    "target_week_sin",
    "target_week_cos",
    "target_is_bd_weekend",
    "lag1_decay",
    "lag2_decay",
    "gap7_decay",
    "gap30_grow",
    "ema30_grow",
    "mean_gap_30",
    "volatility_14",
]


def make_origin_features(df: pd.DataFrame) -> pd.DataFrame:
    """Build strictly causal, scale-invariant origin features from daily Date and Broiler_Price."""
    p = df["Broiler_Price"].astype(float)
    dates = pd.to_datetime(df["Date"])
    doy = dates.dt.dayofyear.to_numpy(dtype=np.float64)
    dow = dates.dt.dayofweek.to_numpy(dtype=np.float64)

    X = pd.DataFrame(index=df.index)
    for k in (1, 2, 3, 5, 7, 14, 21, 30, 60, 90):
        X[f"lag_return_{k}"] = 100.0 * (p / p.shift(k) - 1.0)

    for w in (3, 7, 14, 30, 90):
        r = p.rolling(w)
        rmean = r.mean()
        rstd = r.std()
        X[f"mean_gap_{w}"] = 100.0 * (rmean / p - 1.0)
        X[f"volatility_{w}"] = 100.0 * rstd / p
        X[f"range_{w}"] = 100.0 * (r.max() - r.min()) / p
        X[f"zscore_{w}"] = (p - rmean) / np.maximum(rstd, 1e-6)

    for w in (7, 30, 90):
        ema = p.ewm(span=w, adjust=False).mean()
        X[f"ema_gap_{w}"] = 100.0 * (ema / p - 1.0)

    X["origin_day_sin"] = np.sin(2.0 * np.pi * doy / 365.25)
    X["origin_day_cos"] = np.cos(2.0 * np.pi * doy / 365.25)
    X["origin_halfyear_sin"] = np.sin(4.0 * np.pi * doy / 365.25)
    X["origin_halfyear_cos"] = np.cos(4.0 * np.pi * doy / 365.25)
    X["origin_week_sin"] = np.sin(2.0 * np.pi * dow / 7.0)
    X["origin_week_cos"] = np.cos(2.0 * np.pi * dow / 7.0)
    X["origin_is_bd_weekend"] = np.isin(dow, (4, 5)).astype(np.float64)
    return X


def make_features(df: pd.DataFrame) -> pd.DataFrame:
    """Alias for origin feature extraction."""
    return make_origin_features(df)


def add_horizon_features(
    origin_features: pd.DataFrame,
    origin_dates: pd.Series | pd.DatetimeIndex | np.ndarray,
    horizons: np.ndarray | list[int],
) -> pd.DataFrame:
    """Combine origin features with deterministic target-date, seasonal phase, and horizon-decay features."""
    h = np.asarray(horizons, dtype=np.int64)
    od = pd.to_datetime(origin_dates)
    if len(origin_features) != len(h) or len(od) != len(h):
        raise ValueError("origin_features, origin_dates, and horizons must have equal length.")

    target_dates = pd.DatetimeIndex(od) + pd.to_timedelta(h, unit="D")
    t_doy = target_dates.dayofyear.to_numpy(dtype=np.float64)
    t_dow = target_dates.dayofweek.to_numpy(dtype=np.float64)
    t_month = target_dates.month.to_numpy(dtype=np.float64)

    out = origin_features.reset_index(drop=True).copy()
    h_f = h.astype(np.float64)
    out["horizon_days"] = h_f
    out["log_horizon"] = np.log1p(h_f)
    out["sqrt_horizon"] = np.sqrt(h_f)

    out["target_day_sin"] = np.sin(2.0 * np.pi * t_doy / 365.25)
    out["target_day_cos"] = np.cos(2.0 * np.pi * t_doy / 365.25)
    out["target_halfyear_sin"] = np.sin(4.0 * np.pi * t_doy / 365.25)
    out["target_halfyear_cos"] = np.cos(4.0 * np.pi * t_doy / 365.25)
    out["target_quarter_sin"] = np.sin(8.0 * np.pi * t_doy / 365.25)
    out["target_quarter_cos"] = np.cos(8.0 * np.pi * t_doy / 365.25)
    out["target_week_sin"] = np.sin(2.0 * np.pi * t_dow / 7.0)
    out["target_week_cos"] = np.cos(2.0 * np.pi * t_dow / 7.0)
    out["target_month_sin"] = np.sin(2.0 * np.pi * t_month / 12.0)
    out["target_month_cos"] = np.cos(2.0 * np.pi * t_month / 12.0)
    out["target_is_bd_weekend"] = np.isin(t_dow, (4, 5)).astype(np.float64)

    out["seasonal_sin_diff"] = out["target_day_sin"] - out["origin_day_sin"]
    out["seasonal_cos_diff"] = out["target_day_cos"] - out["origin_day_cos"]
    out["halfyear_sin_diff"] = out["target_halfyear_sin"] - out["origin_halfyear_sin"]
    out["halfyear_cos_diff"] = out["target_halfyear_cos"] - out["origin_halfyear_cos"]

    # Horizon-modulated short-term bounce-back vs medium-term mean reversion
    short_decay = np.exp(-h_f / 4.0)
    med_grow = 1.0 - np.exp(-h_f / 25.0)
    out["lag1_decay"] = out["lag_return_1"] * short_decay
    out["lag2_decay"] = out["lag_return_2"] * short_decay
    out["gap7_decay"] = out["mean_gap_7"] * short_decay
    out["gap30_grow"] = out["mean_gap_30"] * med_grow
    out["ema30_grow"] = out["ema_gap_30"] * med_grow
    return out


def classify_dod_movement(
    prev_price: np.ndarray | float,
    curr_price: np.ndarray | float,
    threshold_value: float = 0.75,
    threshold_mode: str = "pct",
) -> np.ndarray:
    """Classify day-over-day movement into Decreasing, Unchanged, or Increasing."""
    prev_arr = np.asarray(prev_price, dtype=np.float64)
    curr_arr = np.asarray(curr_price, dtype=np.float64)
    if threshold_mode == "pct":
        delta = 100.0 * (curr_arr / np.maximum(prev_arr, 1e-9) - 1.0)
    elif threshold_mode == "bdt":
        delta = curr_arr - prev_arr
    else:
        raise ValueError(f"Unsupported threshold_mode: {threshold_mode!r}")

    labels = np.where(
        delta > threshold_value,
        "Increasing",
        np.where(delta < -threshold_value, "Decreasing", "Unchanged"),
    )
    return labels if np.ndim(prev_price) > 0 or np.ndim(curr_price) > 0 else labels.item()


def direction_to_color(direction: str | np.ndarray) -> str | np.ndarray:
    """Map Increasing/Decreasing/Unchanged to green/red/yellow calendar colors."""
    if isinstance(direction, str):
        return DIRECTION_TO_COLOR[direction]
    arr = np.asarray(direction, dtype=object)
    return np.vectorize(DIRECTION_TO_COLOR.__getitem__)(arr)


def make_sequences(prices: pd.Series | np.ndarray, indices: np.ndarray, lookback: int = 30) -> np.ndarray:
    """Build relative price sequences ending at each origin index."""
    p = np.asarray(prices, dtype=np.float64)
    return np.asarray([100.0 * (p[i - lookback + 1 : i + 1] / p[i] - 1.0) for i in indices], dtype=np.float32)[
        ..., None
    ]