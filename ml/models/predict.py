"""Standalone year-round price & day-over-day calendar inference for AgriMind."""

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
