import assert from 'node:assert/strict';
import test from 'node:test';
import { runMonteCarloRisk } from '../server/ai/monteCarloRisk.ts';

test('PnL bootstrap is reproducible for a fixed seed', () => {
  const input = {
    tradePnlsUsd: [120, -80, 65, -140, 90, 25],
    startingEquity: 10_000,
    simulations: 500,
    seed: 12345,
  };
  assert.deepEqual(runMonteCarloRisk(input), runMonteCarloRisk(input));
});

test('PnL bootstrap reports ending-loss and drawdown-breach probabilities', () => {
  const report = runMonteCarloRisk({
    tradePnlsUsd: [100, -450, -250, 50],
    startingEquity: 10_000,
    simulations: 500,
    seed: 7,
    drawdownThresholdPct: 0.05,
  });
  assert.equal(report.ok, true);
  assert.equal(report.method, 'bootstrap-with-replacement');
  assert.ok(report.probabilityOfLossPct >= 0 && report.probabilityOfLossPct <= 100);
  assert.ok(report.probabilityOfDrawdownBreachPct >= 0 && report.probabilityOfDrawdownBreachPct <= 100);
  assert.ok(report.maxDrawdownPct.p95 >= report.maxDrawdownPct.p50);
  assert.ok(report.endingEquity.p5 <= report.endingEquity.median);
  assert.ok(report.endingEquity.median <= report.endingEquity.p95);
});

test('PnL bootstrap applies dollar PnL additively and handles deterministic gains', () => {
  const report = runMonteCarloRisk({
    tradePnlsUsd: [100, 100, 100],
    startingEquity: 1_000,
    simulations: 100,
    seed: 3,
  });
  assert.equal(report.probabilityOfLossPct, 0);
  assert.equal(report.probabilityOfDrawdownBreachPct, 0);
  assert.equal(report.endingEquity.median, 1_300);
  assert.equal(report.maxDrawdownPct.p95, 0);
});

test('PnL bootstrap rejects invalid samples and settings', () => {
  assert.throws(() => runMonteCarloRisk({ tradePnlsUsd: [10], startingEquity: 100 }), /At least two/);
  assert.throws(() => runMonteCarloRisk({ tradePnlsUsd: [10, Number.NaN], startingEquity: 100 }), /finite/);
  assert.throws(() => runMonteCarloRisk({ tradePnlsUsd: [10, -5], startingEquity: 0 }), /positive finite/);
  assert.throws(() => runMonteCarloRisk({ tradePnlsUsd: [10, -5], startingEquity: 100, simulations: 10 }), /between 100/);
});

test('moving-block bootstrap is reproducible and reports its contiguous block size', () => {
  const input = {
    tradePnlsUsd: [120, -80, 65, -140, 90, 25, -30, 75],
    startingEquity: 10_000,
    simulations: 500,
    resamplingMethod: 'moving-block' as const,
    blockLength: 3,
    seed: 123,
  };
  const first = runMonteCarloRisk(input);
  const second = runMonteCarloRisk(input);
  assert.deepEqual(first, second);
  assert.equal(first.method, 'moving-block-bootstrap');
  assert.equal(first.blockLength, 3);
  assert.ok(first.probabilityOfLossPct >= 0 && first.probabilityOfLossPct <= 100);
  assert.ok(first.probabilityOfDrawdownBreachPct >= 0 && first.probabilityOfDrawdownBreachPct <= 100);
});

test('moving-block bootstrap validates block length and method', () => {
  assert.throws(
    () => runMonteCarloRisk({ tradePnlsUsd: [1, 2, 3], startingEquity: 100, resamplingMethod: 'moving-block', blockLength: 1 }),
    /Block length/
  );
  assert.throws(
    () => runMonteCarloRisk({ tradePnlsUsd: [1, 2, 3], startingEquity: 100, resamplingMethod: 'moving-block', blockLength: 4 }),
    /Block length/
  );
});
