# BTC Trend-Pullback v2 — Experimental Strategy Specification

Status: research candidate only. Not production-ready and not a profitability claim.

## Purpose

Test whether a selective trend-pullback setup improves on the current BTC 1H/4H breakout experiments. Keep this isolated from existing strategies and do not alter production/default strategy behavior.

## Markets and direction

- Primary instrument: BTC/USD spot.
- Spot mode: long-only. Do not simulate shorts on Alpaca spot.
- Evaluate 1H and 4H independently; never mix candle timeframes in one result.
- Use UTC candles and UTC daily VWAP resets.

## Indicators

- EMA(20), EMA(50), EMA(200), calculated from completed candles only.
- RSI(14), Wilder smoothing.
- ADX(14), +DI(14), -DI(14), Wilder smoothing.
- ATR(14), Wilder smoothing.
- Volume SMA(20).
- Session VWAP: cumulative typical-price × volume / cumulative volume since 00:00 UTC.

## Long setup

At candle close, all conditions must be true:

1. Close > EMA(200).
2. EMA(20) > EMA(50).
3. EMA(20) is rising versus its value 3 completed bars earlier.
4. RSI(14) was between 40 and 50 at least once in the preceding 6 completed bars, and now closes back above 50.
5. ADX(14) >= 18 and +DI > -DI.
6. Close > session VWAP.
7. Volume >= 0.90 × SMA(Volume, 20).

Enter at the next candle open. Signals are evaluated only after a candle is complete. No intrabar look-ahead.

## Initial risk and exits

- Initial stop distance: 1.5 × ATR(14) measured at signal close, anchored to actual next-open fill.
- Risk budget: 0.5% of account equity per trade.
- Notional cap: 10% of account equity.
- At +1R: close 50% of position and move remaining stop to break-even, never loosen it.
- At +1.5R: activate a 2.0 × ATR trailing stop based on the highest completed-candle close since entry; stop can only ratchet upward.
- Exit remaining position at stop, or on a completed candle close below EMA(20) AND VWAP, or after 36 bars.
- If a bar touches both stop and target, use the conservative assumption: stop first.
- One open BTC position at a time.

## Execution and costs

- Fill entries at next-bar open.
- Apply configurable taker fees on entry and exit, plus configurable slippage on both sides.
- Use actual position sizing from stop distance and 0.5% risk, then enforce the 10% notional cap.
- Report gross and net results separately.
- Do not use future candle values in indicators, signals, fills, or stops.

## Required comparison

Run the candidate against:
1. Existing ALV3 trend-momentum strategy.
2. Existing RSI-pullback strategy.
3. Existing ATR-breakout strategy.
4. Previous BTC-specific 24-hour-high + VWAP retest baseline.

Test BTC/USD 1H and 4H separately.

## Validation protocol

- Chronological train / validation / untouched holdout; no random shuffling.
- Walk-forward evaluation with fixed parameters during each out-of-sample window.
- Include all trades, including zero-trade periods.
- Report monthly net P&L, return, trade count, win rate, profit factor, expectancy in R, max drawdown, exposure, average holding time, fees and slippage.
- Also report buy-and-hold benchmark for the same dates.
- Reject strategy if it has fewer than 30 out-of-sample trades, net profit factor <= 1.0, or drawdown exceeds the configured risk limit.
- Do not optimize thresholds on the holdout set.
- Parameter sensitivity check around EMA/RSI/ADX/ATR settings to identify fragile results.

## Acceptance criteria

A candidate is only eligible for paper trading if the untouched holdout is net profitable after costs, has profit factor > 1.2, positive expectancy, and acceptable drawdown across more than one walk-forward window. Passing these criteria is not a guarantee of future performance.

## Implementation notes

Implement as a new strategy identifier, leaving existing identifiers and defaults unchanged. Reuse ALV3 indicator and execution/backtest utilities where compatible. Add unit tests for indicator warm-up, no look-ahead, next-bar fills, stop/target same-bar ordering, partial exits, trailing-stop monotonicity, UTC VWAP reset, fee/slippage accounting, and spot long-only behavior.
