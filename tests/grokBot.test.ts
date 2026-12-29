import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import { runGrokBacktest } from '../server/grok/grokBacktester.ts';
import { validateCryptoSymbol } from '../server/grok/grokCryptoGuard.ts';
import {
  GROK_RULE_CATALOG,
  computeGrokSignals,
  type GrokExecutableStrategyId,
} from '../server/grok/grokRules.ts';
import { GrokStore } from '../server/grok/grokStore.ts';

function makeSyntheticCandles(count: number, startPrice = 50_000): OhlcvCandle[] {
  const candles: OhlcvCandle[] = [];
  let price = startPrice;
  const startMs = Date.UTC(2025, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    // Smooth oscillating trend so all 4 causal rules emit real trades
    const wave = Math.sin(i / 8) * 0.018 + Math.cos(i / 17) * 0.011;
    const open = price;
    const close = Math.max(100, open * (1 + wave));
    const high = Math.max(open, close) * 1.006;
    const low = Math.min(open, close) * 0.994;
    const openTime = startMs + i * 3_600_000;
    candles.push({
      openTime,
      closeTime: openTime + 3_599_999,
      open,
      high,
      low,
      close,
      volume: 1000 + (i % 7) * 150,
      closed: true,
    });
    price = close;
  }
  return candles;
}

test('crypto-only guard accepts valid crypto pairs and rejects stocks/ETFs/forex', () => {
  assert.equal(validateCryptoSymbol('BTCUSDT').ok, true);
  assert.equal(validateCryptoSymbol('eth/usdc').ok, true);
  assert.equal(validateCryptoSymbol('sol-usdt').normalized, 'SOLUSDT');

  for (const blocked of ['AAPL', 'TSLA', 'MSFT', 'NVDA', 'SPY', 'QQQ', 'EURUSD', 'AAPLUSDT', 'TSLAUSD', '']) {
    const res = validateCryptoSymbol(blocked);
    assert.equal(res.ok, false, `Expected ${blocked} to be rejected`);
  }
});

test('rule catalog transparently separates VERIFIED, INFERRED, HYPOTHESIS, and UNAVAILABLE', () => {
  const cats = new Set(GROK_RULE_CATALOG.map((r) => r.category));
  assert.ok(cats.has('VERIFIED'));
  assert.ok(cats.has('INFERRED'));
  assert.ok(cats.has('HYPOTHESIS'));
  assert.ok(cats.has('UNAVAILABLE'));

  const unavail = GROK_RULE_CATALOG.filter((r) => r.category === 'UNAVAILABLE');
  assert.ok(unavail.length >= 2);
  assert.ok(unavail.every((r) => r.executable === false));
});

test('all four executable Grok rules are strictly causal (no look-ahead)', () => {
  const full = makeSyntheticCandles(220);
  const cut = 150;
  const prefix = full.slice(0, cut);

  const strategies: GrokExecutableStrategyId[] = [
    'grok_trend_momentum',
    'grok_rsi_pullback',
    'grok_atr_breakout',
    'grok_mean_reversion',
  ];

  for (const strat of strategies) {
    const sigFull = computeGrokSignals(strat, full).slice(0, cut);
    const sigPrefix = computeGrokSignals(strat, prefix);
    assert.deepEqual(sigPrefix, sigFull, `Look-ahead detected in ${strat}`);
  }
});

test('causal 60/20/20 backtester produces split metrics and IID + moving-block bootstrap reports', () => {
  const candles = makeSyntheticCandles(360);
  const report = runGrokBacktest({
    strategyId: 'grok_mean_reversion',
    symbol: 'BTCUSDT',
    interval: '1h',
    candles,
    takerFeeBps: 6,
    slippageBps: 4,
    spreadBps: 2,
  });

  assert.equal(report.splits.train.split, 'TRAIN');
  assert.equal(report.splits.validation.split, 'VALIDATION');
  assert.equal(report.splits.holdout.split, 'HOLDOUT');
  assert.equal(
    report.splits.train.bars + report.splits.validation.bars + report.splits.holdout.bars,
    360
  );
  assert.ok(report.overall.trades >= 2, 'Expected completed trades on oscillating series');
  assert.ok(report.overall.totalCostsUsd > 0, 'Costs must be deducted');
  assert.equal(report.bootstrapRisk.ok, true);
  assert.equal(report.blockBootstrapRisk.ok, true);
  if (report.blockBootstrapRisk.ok) {
    assert.equal(report.blockBootstrapRisk.method, 'moving-block-bootstrap');
  }
});

test('GrokStore isolates state, enforces crypto-only guard, risk caps, holdout tracking, and evidence stats', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-store-test-'));
  const filePath = path.join(tmpDir, 'grok-paper-state.json');

  try {
    let price = 100;
    const store = new GrokStore({
      filePath,
      tickerFetcher: async () => ({ price }),
      klineFetcher: async () => makeSyntheticCandles(240, 100),
    });

    // Reject stock symbol in universe & orders
    assert.throws(() => store.addSymbol('AAPL'), /stock|ETF|equity|crypto/i);
    await assert.rejects(
      () => store.openManualOrder({ symbol: 'TSLAUSDT', side: 'LONG', notionalUsd: 500 }),
      /equity|ETF|crypto/i
    );

    // Enforce max position % cap (default 20% of $10,000 = $2,000)
    await assert.rejects(
      () => store.openManualOrder({ symbol: 'BTCUSDT', side: 'LONG', notionalUsd: 3000 }),
      /max position cap/i
    );

    // Open valid crypto PAPER order & trigger TP on tick
    store.start();
    const { position } = await store.openManualOrder({
      symbol: 'BTCUSDT',
      side: 'LONG',
      notionalUsd: 1000,
      stopLossPct: 2,
      takeProfitPct: 5,
    });
    assert.equal(position.symbol, 'BTCUSDT');

    price = 106; // hits +5% TP
    const tickRes = await store.tick();
    assert.equal(tickRes.closed, 1);
    assert.equal(tickRes.state.positions.length, 0);
    assert.equal(tickRes.state.trades.length, 1);
    assert.equal(tickRes.state.trades[0].exitReason, 'TAKE_PROFIT');
    assert.ok(tickRes.state.trades[0].netPnlUsd > 0);

    // Holdout one-time consumption tracking
    const bt1 = await store.runBacktest({
      strategyId: 'grok_trend_momentum',
      symbol: 'BTCUSDT',
      interval: '1h',
    });
    assert.equal(bt1.report.holdoutPreviouslyConsumed, false);

    const bt2 = await store.runBacktest({
      strategyId: 'grok_rsi_pullback',
      symbol: 'BTCUSDT',
      interval: '1h',
    });
    assert.equal(bt2.report.holdoutPreviouslyConsumed, true);

    // Observable evidence importer rejects equities and computes summary
    const evRes = store.importEvidence([
      { symbol: 'BTCUSDT', side: 'LONG', entryPrice: 90000, exitPrice: 93600, netPnlUsd: 200, holdMinutes: 120 },
      { symbol: 'ETHUSDT', side: 'SHORT', entryPrice: 3200, exitPrice: 3300, netPnlUsd: -100, holdMinutes: 60 },
      { symbol: 'NVDA', side: 'LONG', entryPrice: 120, exitPrice: 130 },
    ]);
    assert.equal(evRes.importedCount, 2);
    assert.equal(evRes.rejected.length, 1);
    assert.equal(evRes.rejected[0].symbol, 'NVDA');
    assert.equal(evRes.state.evidenceSummary.count, 2);
    assert.equal(evRes.state.evidenceSummary.winRatePct, 50);
    assert.equal(evRes.state.evidenceSummary.longBiasPct, 50);

    // Emergency stop halts engine cleanly
    const stopped = store.emergencyStop('Test halt');
    assert.equal(stopped.status, 'emergency_stopped');
    assert.ok(fs.existsSync(filePath));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
