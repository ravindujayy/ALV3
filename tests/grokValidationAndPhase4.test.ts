import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { computeGrokSignals } from '../server/grok/grokRules.ts';
import {
  ORIGINAL_ATR_CHANNEL_BASELINE,
  computeAtrChannelSignals,
  runGrokAtrValidation,
  runGrokAtrValidationSweep,
  verifyAtrChannelNoLookAhead,
} from '../server/grok/grokValidationEngine.ts';
import {
  ForwardPaperEngine,
  type ForwardCandleFetcher,
} from '../server/research/forwardPaperEngine.ts';
import type { OhlcvCandle } from '../src/aiTypes.ts';

function makeTrendBreakoutSeries(count: number, stepMs = 14_400_000, startTs = Date.UTC(2026, 0, 1)): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    // Alternating gentle consolidation + strong breakout waves so ATR expands and breaks channels
    const wave = Math.sin(i / 11) * 1.4;
    const impulse = i % 37 >= 28 && i % 37 <= 34 ? 2.6 : i % 53 >= 44 && i % 53 <= 50 ? -2.4 : 0;
    const drift = 0.08 + wave * 0.25 + impulse;
    const open = price;
    const close = Math.max(10, open + drift);
    const wick = 0.9 + (i % 5) * 0.35 + (impulse !== 0 ? 1.4 : 0);
    const high = Math.max(open, close) + wick;
    const low = Math.max(1, Math.min(open, close) - wick);
    out.push({
      openTime: startTs + i * stepMs,
      closeTime: startTs + (i + 1) * stepMs - 1,
      open,
      high,
      low,
      close,
      volume: 1000 + (impulse !== 0 ? 1600 : (i % 7) * 120),
      closed: true,
    });
    price = close;
  }
  return out;
}

test('Grok ATR Channel Breakdown baseline matches original grokRules.ts signals verbatim', () => {
  const candles = makeTrendBreakoutSeries(260);
  const origSignals = computeGrokSignals('grok_atr_breakout', candles);
  const valSignals = computeAtrChannelSignals(candles, ORIGINAL_ATR_CHANNEL_BASELINE);
  assert.deepEqual(valSignals, origSignals);
});

test('Grok validation engine enforces zero look-ahead and flags data shortfalls honestly', () => {
  const candles = makeTrendBreakoutSeries(300);
  const check = verifyAtrChannelNoLookAhead(candles, ORIGINAL_ATR_CHANNEL_BASELINE, 12);
  assert.equal(check.passed, true);
  assert.equal(check.mismatches, 0);

  const report = runGrokAtrValidation({
    symbol: 'BTCUSDT',
    interval: '4h',
    candles,
    requestedCandles: 1000,
    provider: 'test-synthetic',
    executionProfile: 'taker',
  });
  assert.equal(report.dataAudit.actualCandles, 300);
  assert.equal(report.dataAudit.shortfall, true);
  assert.ok(report.overfittingDiagnostics.flags.some((f) => f.includes('DATA_SHORTFALL')));
  assert.equal(report.lookAheadCheck.passed, true);
});

test('Grok validation engine supports taker, maker, and mixed execution profiles with funding', () => {
  const candles = makeTrendBreakoutSeries(420);
  const taker = runGrokAtrValidation({
    symbol: 'BTCUSDT',
    interval: '4h',
    candles,
    executionProfile: 'taker',
    executionOverride: { fundingRateBpsPer8h: 1 },
  });
  const mixed = runGrokAtrValidation({
    symbol: 'BTCUSDT',
    interval: '4h',
    candles,
    executionProfile: 'mixed',
    executionOverride: { fundingRateBpsPer8h: 1 },
  });
  const maker = runGrokAtrValidation({
    symbol: 'BTCUSDT',
    interval: '4h',
    candles,
    executionProfile: 'maker',
    executionOverride: { fundingRateBpsPer8h: 1 },
  });

  assert.equal(taker.makerStats, null);
  assert.ok(mixed.makerStats !== null);
  assert.ok(maker.makerStats !== null);
  assert.ok(taker.overall.trades > 0);
  assert.ok(taker.overall.fundingCostUsd > 0);

  const sweep = runGrokAtrValidationSweep({
    symbol: 'BTCUSDT',
    interval: '4h',
    candles,
    requestedCandles: 420,
    provider: 'test-synthetic',
    executionProfile: 'mixed',
  });
  assert.equal(sweep.variants.length, 9);
  assert.equal(sweep.variants.filter((v) => v.isBaseline).length, 1);
  assert.ok(sweep.parameterSensitivity.testedNeighbors >= 4);
});

test('Phase 4 ForwardPaperEngine initializes 3 isolated PAPER experiments defaulting to WAITING_DATA', () => {
  const tmpFile = path.join(os.tmpdir(), `alv3-p4-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  try {
    const engine = new ForwardPaperEngine({ filePath: tmpFile });
    const list = engine.getAllSummaries();
    assert.equal(list.length, 3);
    const ids = list.map((e) => e.experimentId).sort();
    assert.deepEqual(ids, [
      'exp_grok_v1_baseline_1d',
      'exp_grok_v2_mtf_retest_4h',
      'exp_vibe_v2_mom_brk_4h',
    ]);
    for (const exp of list) {
      assert.equal(exp.mode, 'PAPER');
      assert.equal(exp.status, 'WAITING_DATA');
      assert.equal(exp.forwardMetrics.closedTrades, 0);
      assert.equal(exp.forwardMetrics.startingCapitalUsd, 10_000);
      assert.ok(exp.historicalReference.netPnlNote.length > 0);
    }
    assert.throws(() => engine.updateExecutionConfig('exp_vibe_v2_mom_brk_4h', { mode: 'LIVE' }), /locked/i);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('Phase 4 ForwardPaperEngine enforces forming-candle filter, restart idempotency, staleness, data errors, and isolation', async () => {
  const tmpFile = path.join(os.tmpdir(), `alv3-p4-restart-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  try {
    const base4h = makeTrendBreakoutSeries(160, 14_400_000, Date.UTC(2026, 10, 1));
    const latestClosed = base4h[base4h.length - 1];
    const nowFresh = latestClosed.closeTime + 60_000;

    // Include one unclosed forming bar that MUST be ignored
    const withForming = [
      ...base4h,
      {
        openTime: latestClosed.closeTime + 1,
        closeTime: latestClosed.closeTime + 14_400_000,
        open: latestClosed.close,
        high: latestClosed.close * 1.15,
        low: latestClosed.close * 0.85,
        close: latestClosed.close * 1.1,
        volume: 99999,
        closed: false,
      },
    ];

    const fakeFetcher: ForwardCandleFetcher = async (_sym, interval) => ({
      candles: interval === '1d' ? makeTrendBreakoutSeries(120, 86_400_000, Date.UTC(2026, 6, 1)) : withForming,
      provider: 'test-feed',
    });

    const engine1 = new ForwardPaperEngine({ filePath: tmpFile, fetcher: fakeFetcher });
    engine1.startExperiment('exp_vibe_v2_mom_brk_4h');
    engine1.updateExecutionConfig('exp_vibe_v2_mom_brk_4h', { executionProfile: 'taker' });
    const afterTick1 = await engine1.tickExperiment('exp_vibe_v2_mom_brk_4h', { nowMs: nowFresh });
    assert.equal(afterTick1.status, 'RUNNING');
    assert.equal(afterTick1.symbolHealth.BTCUSDT.lastClosedOpenTime, latestClosed.openTime);

    // Other two experiments remain completely isolated in WAITING_DATA
    assert.equal(engine1.getSummary('exp_grok_v2_mtf_retest_4h').status, 'WAITING_DATA');
    assert.equal(engine1.getSummary('exp_grok_v1_baseline_1d').status, 'WAITING_DATA');

    const posCount1 = afterTick1.openPositions.length;
    const ordCount1 = afterTick1.activeOrders.length;
    const tradeCount1 = afterTick1.closedTrades.length;

    // Simulate full process restart by instantiating a brand new ForwardPaperEngine from disk
    const engine2 = new ForwardPaperEngine({ filePath: tmpFile, fetcher: fakeFetcher });
    const afterRestartTick = await engine2.tickExperiment('exp_vibe_v2_mom_brk_4h', { nowMs: nowFresh + 5_000 });
    assert.equal(afterRestartTick.openPositions.length, posCount1);
    assert.equal(afterRestartTick.activeOrders.length, ordCount1);
    assert.equal(afterRestartTick.closedTrades.length, tradeCount1);

    // Check STALE_DATA honesty when clock advances far beyond 2.5 × interval
    const staleTick = await engine2.tickExperiment('exp_vibe_v2_mom_brk_4h', {
      nowMs: latestClosed.closeTime + 14_400_000 * 6,
    });
    assert.equal(staleTick.status, 'STALE_DATA');

    // Check DATA_ERROR honesty when feed fails
    const failingEngine = new ForwardPaperEngine({
      filePath: tmpFile,
      fetcher: async () => {
        throw new Error('HTTP 429 rate limited');
      },
    });
    const errTick = await failingEngine.tickExperiment('exp_grok_v2_mtf_retest_4h', { nowMs: nowFresh });
    assert.equal(errTick.status, 'DATA_ERROR');
    assert.equal(errTick.consecutiveDataErrors, 1);
    assert.ok((errTick.lastDataError ?? '').includes('429'));
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('Phase 4 ForwardPaperEngine circuit breaker reset lands in PAUSED and does not auto-resume', () => {
  const tmpFile = path.join(os.tmpdir(), `alv3-p4-cb-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  try {
    const engine = new ForwardPaperEngine({ filePath: tmpFile });
    // Inject a halted state directly on disk to test restart + reset-guard safety
    const raw = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
    raw.experiments[0].haltedReason = 'Max drawdown limit reached (12.5% >= 12.0%).';
    raw.experiments[0].status = 'CIRCUIT_BREAKER_HALT';
    raw.experiments[0].enabled = false;
    fs.writeFileSync(tmpFile, JSON.stringify(raw, null, 2));

    const reloaded = new ForwardPaperEngine({ filePath: tmpFile });
    assert.throws(() => reloaded.startExperiment(raw.experiments[0].experimentId), /halted/i);
    const reset = reloaded.resetCircuitBreaker(raw.experiments[0].experimentId);
    assert.equal(reset.status, 'PAUSED');
    assert.equal(reset.enabled, false);
    assert.equal(reset.haltedReason, null);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});
