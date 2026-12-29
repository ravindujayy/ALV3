# Native Research Replay Adapter

## Purpose

Research proposals are untrusted evidence. This adapter lets ALV3 independently replay a narrowly defined, declarative strategy configuration through the existing ALV3 rule engine and backtester. It does not execute Python, JavaScript, framework plugins, imported code, or upstream bot runtimes.

## Adapter contract

A proposal must use:

- `strategyId`: `alv3-rule-config`
- `strategyVersion`: `1.0.0`
- `marketType`: `spot`
- A source already accepted by the research proposal intake.
- `configManifest` with exactly `engine`, `engineVersion`, and `strategyConfig`.

The manifest engine must be `alv3-rule-engine`, version `1.0.0`. `strategyConfig` must be a complete ALV3 `StrategyConfig` accepted without silent defaults or clamping. The proposal's SHA-256 `configHash` covers the entire canonical manifest.

Example manifest shape:

```json
{
  "engine": "alv3-rule-engine",
  "engineVersion": "1.0.0",
  "strategyConfig": {
    "name": "Example EMA rule",
    "description": "A declarative ALV3 rule strategy",
    "symbol": "BTCUSDT",
    "timeframe": "1h",
    "direction": "LONG",
    "marketType": "spot",
    "entryLong": { "logic": "AND", "conditions": [{ "left": { "kind": "indicator", "indicator": "price" }, "operator": "crosses_above", "right": { "kind": "indicator", "indicator": "ema", "period": 20 } }] },
    "exitLong": { "logic": "AND", "conditions": [{ "left": { "kind": "indicator", "indicator": "price" }, "operator": "crosses_below", "right": { "kind": "indicator", "indicator": "ema", "period": 20 } }] },
    "risk": {
      "stopLossType": "percent", "stopLossValue": 2,
      "takeProfitType": "percent", "takeProfitValue": 4,
      "riskPerTradePct": 1, "maxPositionPct": 25
    },
    "fees": {
      "makerBps": 5, "takerBps": 8, "slippageBps": 3,
      "spreadBps": 2, "fundingRate8hBps": 0
    }
  }
}
```

The example is a schema illustration, not a recommended trading strategy. A real manifest must include valid entry rules for its selected direction and an exit rule where appropriate.

## Replay methodology

1. Load up to 3,000 closed historical spot candles using ALV3's existing historical cache/loader.
2. Reject datasets with gaps, duplicates, invalid bars, stale data, incomplete coverage, non-monotonic ordering, or a failed tail refresh.
3. Re-validate the stored manifest hash and require exact strategy ID/version and matching symbol, timeframe, direction and market type.
4. Split candles chronologically into train, validation and holdout windows, with embargo bars between windows.
5. Run each window independently through `runBacktestOnCandles`. Signals are evaluated on a closed bar and fills are modeled on the next bar by the existing engine.
6. Apply the more conservative of the strategy's declared costs and proposal costs. The initial adapter is spot-only, long-only and uses taker fees; short/margin and perpetual funding/borrow replay are deliberately unsupported.
7. Persist summary metrics and mark the holdout range consumed. A proposal can be replayed once, and future proposals cannot reuse an overlapping consumed replay range.

## Safety boundaries

- No framework-supplied code is executed.
- No PAPER balance, positions, trades, order manager, risk settings or exchange order methods are accessed.
- No live order, wallet, signing or exchange credential is used.
- No automatic promotion or forward-shadow enrollment occurs.
- Holdout metrics are one-time evidence, not an optimization target. A replay does not establish profitability.
- The API requires `RESEARCH_ADAPTER_INGEST_TOKEN` and is disabled when the token is not configured.

## Next validation gates

Add independently versioned adapters only when their semantics can be represented exactly in the native rule model or in a separately audited deterministic implementation. Add realistic funding/borrow histories before considering perpetual markets. Require walk-forward and forward-shadow evidence before any human promotion review.