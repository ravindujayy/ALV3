import assert from 'node:assert/strict';
import test from 'node:test';
import { runMonteCarloRisk } from '../server/ai/monteCarloRisk.ts';

test('Monte Carlo bootstrap is reproducible for a fixed seed', () => {
  const input = {
    tradeReturns: [0.02, -0.01, 0.015, -0.025, 0.01, 0.005],
    simulations: 500,
    seed: 12345,
  };
  assert.deepEqual(runMonteCarloRisk(input), runMonteCarloRisk(input));
});

test('Monte Carlo report exposes loss and drawdown risk without hiding negative outcomes', () => {
  const report = runMonteCarloRisk({
    tradeReturns: [0.01, -0.04, -0.02, 0.005],
    simulations: 500,
    seed: 7,
    ruinDrawdownPct: 0.1,
  });
  assert.equal(report.method, 'bootstrap-with-replacement');
  assert.ok(report.probabilityOfLossPct >= 0 && report.probabilityOfLossPct <= 100);
  assert.ok(report.probabilityOfRuinPct >= 0 && report.probabilityOfRuinPct <= 100);
  assert.ok(report.maxDrawdownPct.p95 >= report.maxDrawdownPct.p50);
  assert.ok(report.totalReturnPct.p5 <= report.totalReturnPct.median);
  assert.ok(report.totalReturnPct.median <= report.totalReturnPct.p95);
});

test('Monte Carlo rejects insufficient, non-finite, or impossible returns', () => {
  assert.throws(() => runMonteCarloRisk({ tradeReturns: [0.1] }), /At least two/);
  assert.throws(() => runMonteCarloRisk({ tradeReturns: [0.1, Number.NaN] }), /finite/);
  assert.throws(() => runMonteCarloRisk({ tradeReturns: [0.1, -1] }), /greater than -1/);
  assert.throws(() => runMonteCarloRisk({ tradeReturns: [0.1, -0.1], simulations: 10 }), /between 100/);
});
