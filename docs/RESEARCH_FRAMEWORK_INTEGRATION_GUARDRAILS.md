# Research Framework Integration — Safe Path

**Status:** implementation guardrails  
**Target:** `main`  
**Working branch:** `integration/research-adapters-safe-path`  
**Baseline:** `9efc9c28769517b798f4a5bced69a8ae85a0dcdd`

## Objective

Reuse research, market-data, strategy-validation and portfolio-risk ideas from the reviewed repositories without introducing competing trading engines, duplicate risk authorities, or a second PAPER account.

This work is research-first. It does not claim profitability and does not enable live exchange orders, wallet signing, or private-key use.

## Source-of-truth rules

1. ALV3 `main` remains the product source of truth.
2. Google AI Studio remains connected to ALV3 `main`; development happens on this isolated branch and is not visible in AI Studio until reviewed changes are merged and pulled.
3. The existing active Vibe-Trading workflow is the primary crypto strategy research and validation surface.
4. The existing ALV3 risk authority and PAPER execution path remain authoritative. Do not introduce a second paper wallet, balance, position ledger, order manager, or independent risk limit.
5. The existing Arbitrum arbitrage paper bot is a separate product workflow; do not connect crypto spot framework adapters to its EVM/DEX order path.

## Repository disposition

| Source | Permitted reuse | Not permitted |
|---|---|---|
| CCXT | Public market-data adapter patterns; reuse the existing vendored loader where suitable | New independent order execution |
| Sunday Quant Scientist | Individually selected, documented research methods | Bulk import of notebooks as production strategies |
| StockSharp | Architectural reference only unless a separate .NET runtime is explicitly approved | Adding a second platform/runtime to the Node/Python app |
| EliteQuant | Discover and assess individual upstream projects | Treating the catalogue as a production framework |
| Freqtrade | Backtest, dry-run, hyperparameter-validation concepts; isolated runner only after licence review | Copying GPL-3.0 code into ALV3 without a licence decision; competing bot engine |
| Howtrader | Decimal precision, event sequencing, reconnect and gateway reliability patterns | Independent execution engine or private-key/order path |
| Quant Developers Resources | Research/reference discovery | Runtime dependency |
| quant-trading | Candidate strategy ideas after independent implementation and validation | Trusting frictionless backtests that omit realistic costs |
| Riskfolio-Lib | Offline portfolio-allocation and tail-risk research; isolated Python service if justified | Replacing ALV3's risk authority or directly placing orders |
| TradingAgents | Advisory research output and structured rationale | Direct order submission |
| AutoHedge | Portable strategy/risk research only after exchange and market assumptions are verified | Assuming Solana/Jupiter execution is compatible with centralized-exchange Spot |
| Vibe-Trading | Existing vendored research, factor, validation and forward-shadow capabilities | Duplicating the existing Vibe pipeline |

## Required data flow

```text
Public market data
       |
       v
Validated data adapter (freshness, symbol, timeframe, source)
       |
       v
Research adapters (advisory proposals only)
       |
       v
Common proposal schema + provenance
       |
       v
Existing ALV3 strategy validation
(backtest, out-of-sample, walk-forward, costs, stress)
       |
       v
Existing ALV3 risk authority
       |
       v
Existing PAPER execution path
       |
       v
Existing performance/evidence reporting
```

A framework proposal is not an order. Research adapters must not call execution functions or write to a second account ledger.

## Adapter contract requirements

Every adapter must expose:

- stable adapter ID and version;
- source repository and pinned upstream commit/version;
- symbol, market type, timeframe and data-source provenance;
- observation/generated timestamps and expiry;
- strategy ID/version and reproducible configuration hash;
- direction/target exposure, confidence and rationale as advisory fields;
- warm-up/sample size and all assumptions;
- gross and net results with explicit fees, spread, slippage, funding/borrow and market-impact assumptions;
- train/validation/test boundaries and walk-forward fold results;
- machine-readable errors, timeout and health state.

Reject or quarantine proposals with stale/future timestamps, unsupported instruments, incomplete provenance, non-finite values, unpinned strategy versions, missing cost assumptions, or insufficient samples. Service unavailability must fail closed.

## PAPER and risk invariants

- One risk authority decides whether a proposal may proceed and determines sizing.
- One existing PAPER execution path records simulated fills and account state.
- Research adapters never set their own account balance, bypass risk limits, or open/close positions independently.
- No live order endpoint, exchange credential, wallet, signing key, or private key is added.
- Any proposed PAPER execution must be idempotent and carry a unique proposal/intent ID.
- A rejected proposal remains visible as rejected research evidence; it must not be silently retried as an order.

## Validation and promotion gates

1. Unit tests for schema validation, stale/future data, duplicate IDs, unsupported symbols and malformed numeric values.
2. Contract tests for timeouts, service-down behavior, invalid responses and version mismatches.
3. Deterministic backtests with chronological splits and no look-ahead.
4. Walk-forward and untouched out-of-sample evaluation.
5. Fees, spread, slippage, funding/borrow and liquidity/market-impact stress.
6. Multiple-market and multiple-regime robustness checks; correct for multiple strategy trials.
7. Forward PAPER observation against simple baselines.
8. Promotion only after evidence is reproducible and risk-approved; no performance claim before measured results.

## First implementation sequence

1. Map the active Vibe-Trading validation and forward-shadow interfaces on the current baseline.
2. Define a typed, research-only proposal contract and provenance record.
3. Add one adapter at a time, beginning with public market-data normalization/reuse of the existing CCXT loader.
4. Route accepted proposals through existing validation and risk interfaces; do not add a new paper ledger.
5. Add contract and fail-closed tests before exposing controls in the UI.
6. Keep adapters marked unavailable until their runtime, credentials (if any), health checks and end-to-end paper evidence are actually verified.

## Known integration caveats

- Freqtrade is GPL-3.0: review distribution and derivative-work obligations before copying or embedding its code. Prefer independent implementations or isolated service boundaries until legal compatibility is decided.
- StockSharp is a .NET ecosystem; ALV3 is primarily TypeScript/Node with a Python Vibe service.
- Riskfolio-Lib is a Python/CVXPY dependency and should remain an offline research component unless operational need justifies a secured isolated service.
- Howtrader and Freqtrade are full bot frameworks; importing their execution loops would create competing execution and risk systems.
- CCXT market-data support does not imply live-order permission.

## Acceptance criteria

- `main` remains unchanged until reviewed PR approval.
- No duplicate PAPER account or risk authority exists.
- All adapter output is advisory and provenance-bearing.
- All failures are explicit and fail closed.
- Existing ALV3 tests pass and new adapter contract tests cover the invariants above.
- No profitability, win-rate or drawdown-improvement claim is made without out-of-sample and PAPER evidence.
