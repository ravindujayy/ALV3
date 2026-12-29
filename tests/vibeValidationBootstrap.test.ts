import assert from 'node:assert/strict';
import test from 'node:test';
import type { BacktestResult } from '../src/aiTypes.ts';
import { validateBacktestResult } from '../server/vibe/vibeQuant.ts';

test('active Vibe validation returns both IID and moving-block drawdown reports', () => {
  const startingEquity = 10_000;
  const pnls = Array.from({ length: 20 }, (_, index) => (index % 4 === 0 ? -85 : 110));
  let equity = startingEquity;
  const trades = pnls.map((netPnlUsd, index) => {
    equity += netPnlUsd;
    return {
      id: `trade-${index}`,
      side: 'LONG' as const,
      entryTime: index * 3_600_000,
      exitTime: (index + 1) * 3_600_000,
      entryPrice: 100,
      exitPrice: 101,
      quantity: 1,
      notionalUsd: 100,
      grossPnlUsd: netPnlUsd,
      feesUsd: 0,
      slippageUsd: 0,
      fundingUsd: 0,
      netPnlUsd,
      returnPct: netPnlUsd,
      exitReason: 'SIGNAL' as const,
      barsHeld: 1,
      maePct: 0,
      mfePct: 0,
    };
  });
  const equityCurve = trades.map((trade, index) => ({
    time: trade.exitTime,
    equityUsd: startingEquity + pnls.slice(0, index + 1).reduce((sum, pnl) => sum + pnl, 0),
    drawdownPct: 0,
    benchmarkEquityUsd: startingEquity,
  }));
  const backtest = {
    interval: '1h',
    metrics: { startingBalanceUsd: startingEquity },
    trades,
    equityCurve,
  } as unknown as BacktestResult;

  const report = validateBacktestResult(backtest, {
    nSimulations: 100,
    nBootstrap: 100,
    nWindows: 2,
    seed: 20261229,
  });

  assert.equal(report.bootstrapRisk.ok, true);
  assert.equal(report.blockBootstrapRisk.ok, true);
  if (!report.bootstrapRisk.ok || !report.blockBootstrapRisk.ok) return;
  assert.equal(report.bootstrapRisk.method, 'bootstrap-with-replacement');
  assert.equal(report.blockBootstrapRisk.method, 'moving-block-bootstrap');
  assert.equal(report.blockBootstrapRisk.blockLength, 4);
  assert.equal(report.blockBootstrapRisk.tradesPerSimulation, trades.length);
});
