# Active Vibe-Trading Integration Map

**Baseline:** `main` at `9efc9c28769517b798f4a5bced69a8ae85a0dcdd`  
**Working branch:** `integration/research-adapters-safe-path`

This note records the verified integration points before code changes. It supersedes any ambiguous use of the phrase "existing ALV3 PAPER pipeline": for crypto strategy proposals, the active destination is the existing Vibe-Trading paper workflow, not the Arbitrum arbitrage paper bot and not a newly created framework paper account.

## Verified active components

- `server/vibe/vibePaperStore.ts`: existing Vibe-Trading PAPER state and execution owner.
- `server/vibe/vibeQuant.ts`: existing quant calculations and validation helpers, including bootstrap and walk-forward reports.
- `server/vibe/vibeDiscovery.ts`: strategy/factor discovery and candidate lifecycle.
- `server/vibe/vibeResearchScheduler.ts`: research run scheduling.
- `server/vibe/vibeForwardShadow.ts`: forward-shadow candidate observation, costs, controls and evidence.
- `server/vibe/vibeHistory.ts` and `server/vibe/vibeHoldout.ts`: historical dataset and holdout support.
- `server/vibe/vibeService.ts` and `server/vibe/vibe_bridge.py`: vendored Vibe-Trading bridge and runtime status.
- `server/ai/monteCarloRisk.ts`: existing bootstrap risk analysis.
- `src/components/VibeTradingTab.tsx` and `src/components/vibe/*`: active Vibe-Trading UI.

## Existing API surface (server.ts)

- `GET /api/vibe/status`
- `GET /api/vibe/alphas`, `/alphas/stats`, `/alphas/computable`
- `POST /api/vibe/alphas/evaluate`
- `POST /api/vibe/quant/regime`, `/quant/optimize`
- `GET /api/vibe/performance`
- `GET /api/vibe/discovery/state`, `/discovery/catalog`
- `POST /api/vibe/discovery/run`
- `GET /api/vibe/paper/state`
- `POST /api/vibe/paper/start`, `/stop`, `/pause`, `/resume`, `/tick`, `/risk`, `/symbols`, `/order`
- `POST /api/vibe/backtest`, `/backtest/:id/validate`
- `POST /api/vibe/research`

The exact current handlers and store methods must be re-read before modifying any call sites; the list above is an integration map, not permission to bypass their validation.

## Critical boundary

The arbitrage PAPER bot in `server/paperBot.ts` models Arbitrum DEX opportunities and must remain isolated from crypto Spot research adapters. The separate `FrameworkPaperStore` from the old PR #2 must not be copied into the active branch. A proposal may only be translated into an existing Vibe strategy/backtest or an explicitly approved Vibe PAPER action after passing the Vibe store's current risk and validation checks.

## Proposed adapter lifecycle

1. Adapter emits a research proposal only; it cannot submit an order or modify PAPER balances.
2. API validates schema, registered source, pinned version/config hash, timestamp freshness, supported Spot symbol, timeframe, finite metrics and provenance.
3. Proposal is saved as research evidence with a stable unique ID; duplicate IDs are rejected.
4. Proposal is evaluated using existing Vibe historical/backtest/walk-forward/cost and holdout machinery. Research adapter metrics are treated as untrusted claims until reproduced locally.
5. Candidate remains research-only or forward-shadow until its evidence satisfies the existing lifecycle gates.
6. Only a separately approved candidate can be considered by the existing Vibe PAPER workflow. The Vibe store remains the sole owner of PAPER positions, balances, risk settings and fills.

## Immediate implementation order

- First add a pure TypeScript proposal validator and tests (no new HTTP execution route yet).
- Then add an evidence-only intake/list endpoint; it must not call `openPosition`, `runTick`, or any order method.
- Add a replay/evaluation bridge using existing Vibe backtest and forward-shadow interfaces, without auto-promoting candidates.
- Only after the above tests pass should UI expose adapter health and proposal/evidence cards.
- Do not add adapter package dependencies to root `package.json` until their runtime need is demonstrated.

## Required tests

- accepted valid proposal from allowlisted source;
- unknown source, stale/future/expired proposal;
- unsupported symbol/timeframe/market type;
- duplicate proposal ID and duplicate strategy version/config hash;
- NaN, Infinity, malformed rationale, missing provenance, invalid hash;
- adapter timeout, unavailable service, invalid response and incompatible adapter version;
- evidence-only intake does not change Vibe PAPER cash, positions, trades, or scheduler state;
- explicit candidate evaluation is deterministic and never auto-promotes;
- no route reachable from an adapter can submit live or private exchange orders.
