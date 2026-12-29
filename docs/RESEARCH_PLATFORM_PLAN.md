# QuantLab — fresh research workspace

## Product direction

This branch is a clean research-first workspace built from the repository analysis and implementation work developed in the Arb Lab sessions. It is not a migration of the old Arb Lab dashboard.

The only legacy area intentionally retained in the new navigation is **Arbitrage Trading**, kept as a separate reserved workstream for later development. The current research workspace does not call its scanner, execution, or trading controls.

## Research capabilities in scope

1. Strategy research and hypothesis registry.
2. Historical backtesting with causal bar-by-bar evaluation.
3. Realistic execution costs: maker/taker fees, spread, slippage, market impact, funding and borrow costs.
4. Chronological train / validation / out-of-sample splits.
5. Walk-forward validation and parameter stability.
6. Regime-conditioned performance and fragility analysis.
7. Portfolio risk, historical CVaR / expected shortfall and Monte Carlo drawdown diagnostics.
8. Market-data integrity and provenance checks.
9. Execution reconciliation diagnostics for research / PAPER evidence.
10. Reproducible evidence records and framework adapter boundaries.

## Repository research sources

- `freqtrade/freqtrade`: strategy lifecycle, backtesting and dry-run research patterns.
- `ccxt/ccxt`: public exchange market-data abstraction.
- `dcajasn/Riskfolio-Lib`: portfolio risk and CVaR methodology.
- `StockSharp/StockSharp`: event-driven infrastructure and connector patterns.
- `EliteQuant/EliteQuant`: quant-platform architecture.
- `51bitquant/howtrader`: event-driven quant trading framework patterns.
- `je-suis-tm/quant-trading`: strategy and indicator research references.
- `quant-science/sunday-quant-scientist`: research notebooks and statistical experimentation.
- `cybergeekgyan/Quant-Developers-Resources`: ecosystem reference catalogue.

These repositories are research inputs, not proof that their projects are installed or running inside this application.

## Safety and evidence rules

- Research and PAPER only. No live order routing, signing, wallet interaction or real-money execution.
- Research modules must not create a parallel order manager.
- Existing Arbitrage Trading implementation is isolated for future work.
- No performance or profitability claim without reproducible out-of-sample and forward PAPER evidence.
- Invalid, stale, incomplete or contradictory market data must block a run.
- Every accepted result must retain its strategy version, data fingerprint, configuration, cost assumptions and validation report.
- Adapter status must distinguish research source, planned adapter, implemented adapter and verified runtime integration.

## Current implementation state

The first commit establishes the new navigation, visual system and research workflow screens. Several panels intentionally show unavailable values until their server-side research runners and evidence storage are connected. Illustrative charts are explicitly marked as demo data and must never be treated as trading performance.

## Next engineering stages

1. Port selected research engines and types from the analysed repositories without bringing across the old application shell.
2. Implement server-side data validation, backtest, walk-forward, risk and evidence APIs.
3. Add deterministic tests for look-ahead prevention, fee/slippage accounting, chronological splits, data integrity, risk limits and evidence recomputation.
4. Connect framework adapters behind authenticated, fail-closed interfaces.
5. Verify the complete build and PAPER-only end-to-end workflow before calling any capability integrated.
