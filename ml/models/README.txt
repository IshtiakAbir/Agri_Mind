AgriMind Market Intelligence V3 (Year-Round Daily & Calendar DoD)
Data mode: simulated
Price type: retail
Selected price model: SeasonalRidge
Selected next-day (1d) direction model: LogisticRegression
Selected calendar (2..365d) direction model: ExtraTrees
Day-over-day threshold: +/-0.75 (pct)
Calendar legend: Increasing=green | Decreasing=red | Unchanged=yellow

WARNING: Simulated-only experiment; do not use as observed Bangladesh market data or for real selling decisions.
For inference (full 365-day calendar): python predict.py example_history.csv --days 365
For a specific month: python predict.py example_history.csv --month 2027-01
Override tolerance: python predict.py example_history.csv --threshold-pct 1.0
