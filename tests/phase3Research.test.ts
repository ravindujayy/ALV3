import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildCryptoIndicatorFrame } from '../server/ai/cryptoContext.ts';
import { analyzeCandleQuality, loadResearchCandlesFromDisk } from '../server/research/dataQuality.ts';
import { runStrategyExperiment } from '../server/research/experimentEngine.ts';
import { GROK_CANDIDATES } from '../server/research/grokCandidates.ts';
import { ResearchStore } from '../server/research/researchStore.ts';
import { VIBE_CANDIDATES } from '../server/research/vibeCandidates.ts';

test('analyzeCandleQuality reports clean multi-cycle BTC 4h dataset and detects injected gaps/duplicates', () => {
  const loaded = loadResearchCandlesFromDisk('BTCUSDT', '4h');
  assert.ok(loaded && loaded.candles.length >= 1500, 'Expected real cached BTCUSDT 4h dataset');
  const q = analyzeCandleQuality('BTCUSDT', '4h', loaded.candles, loaded.source);
  assert.equal(q.gapSegments, 0);
  assert.equal(q.duplicateTimestamps, 0);
  assert.equal(q.invalidOhlcCount, 0);
  assert.equal(q.marketCycleLabel, 'MIXED');
  assert.equal(q.sufficientForOos, true);

  // Inject duplicate + gap
  const broken = [...loaded.candles.slice(0, 100), loaded.candles[99], ...loaded.candles.slice(105, 160)];
  const qb = analyzeCandleQuality('BTCUSDT', '4h', broken, 'test');
  assert.equal(qb.duplicateTimestamps, 1);
  assert.ok(qb.gapSegments >= 1);
});

test('all Vibe and Grok Phase 3 research candidates are strictly causal (zero look-ahead)', () => {
  const loaded = loadResearchCandlesFromDisk('BTCUSDT', '4h')!;
  const full = loaded.candles.slice(0, 260);
  const cut = 200;
  const prefix = full.slice(0, cut);
  const frameFull = buildCryptoIndicatorFrame(full, 24);
  const framePrefix = buildCryptoIndicatorFrame(prefix, 24);

  for (const cand of [...VIBE_CANDIDATES, ...GROK_CANDIDATES]) {
    for (let i = 60; i < cut; i++) {
      const sFull = cand.evaluate(full, frameFull, i, 'NEUTRAL');
      const sPre = cand.evaluate(prefix, framePrefix, i, 'NEUTRAL');
      assert.deepEqual(sPre, sFull, `Look-ahead detected in ${cand.id} at bar ${i}`);
    }
  }
});

test('experiment engine computes funding cost, long/short breakdown, monthly returns, walk-forward, and bootstrap', () => {
  const loaded = loadResearchCandlesFromDisk('BTCUSDT', '4h')!;
  const cand = GROK_CANDIDATES.find((c) => c.id === 'grok_v2_mtf_retest')!;
  const r = runStrategyExperiment({
    candidate: cand,
    symbol: 'BTCUSDT',
    interval: '4h',
    candles: loaded.candles,
    riskOverride: { fundingRateBpsPer8h: 1 },
  });

  assert.equal(r.engine, 'grok');
  assert.equal(r.splits.train.bars + r.splits.validation.bars + r.splits.holdout.bars, r.candleCount);
  assert.ok(r.overall.trades >= 5);
  assert.ok(r.overall.fundingCostUsd > 0, 'Funding cost must be applied when rate > 0');
  assert.ok(r.overall.totalCostsUsd > r.overall.fundingCostUsd);
  assert.ok(r.walkForward.length === 4);
  assert.ok(r.monthlyReturns.length >= 3);
  assert.equal(r.bootstrapRisk.ok, true);
  assert.equal(r.blockBootstrapRisk.ok, true);
});

test('ResearchStore promotion gate blocks negative-OOS promotion and requires explicit approval', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv3-res-store-'));
  try {
    const store = new ResearchStore(path.join(tmpDir, 'experiments.json'));
    const loaded = loadResearchCandlesFromDisk('BTCUSDT', '4h')!;
    const eth = loadResearchCandlesFromDisk('ETHUSDT', '4h')!;

    // Use a candidate that lost on ETH 4h OOS
    const negCand = VIBE_CANDIDATES.find((c) => c.id === 'vibe_v2_momentum_breakout')!;
    const negRes = runStrategyExperiment({ candidate: negCand, symbol: 'ETHUSDT', interval: '4h', candles: eth.candles });
    assert.ok(negRes.splits.holdout.expectancyUsd <= 0);
    const negRec = store.saveExperiment(negRes);
    assert.throws(() => store.transitionStatus(negRec.id, 'CANDIDATE'), /negative-OOS/i);
    assert.throws(() => store.transitionStatus(negRec.id, 'APPROVED_PAPER', 'try', true), /Promotion blocked/i);

    // Verify explicit approval required even on positive-OOS candidate
    const base = GROK_CANDIDATES.find((c) => c.id === 'grok_v1_baseline')!;
    const baseRec = store.saveExperiment(runStrategyExperiment({ candidate: base, symbol: 'BTCUSDT', interval: '4h', candles: loaded.candles }));
    assert.throws(() => store.transitionStatus(baseRec.id, 'APPROVED_PAPER', 'no approval', false), /Explicit approval/i);
    assert.throws(() => store.transitionStatus(baseRec.id, 'APPROVED_PAPER', 'baseline', true), /Baseline/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
