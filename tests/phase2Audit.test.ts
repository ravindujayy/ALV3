import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import { buildGrokArenaWatchlist } from '../server/grok/grokArenaStrategy.ts';
import { GrokStore } from '../server/grok/grokStore.ts';
import { GrokArenaStore } from '../server/grok/grokArenaStore.ts';
import { VibeUnifiedStore } from '../server/vibe/vibeUnifiedStore.ts';

function makeCandles(count: number, trend = 0.001, startPrice = 50_000): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = startPrice;
  const startMs = Date.UTC(2026, 10, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 0.008 + trend;
    const open = price;
    const close = Math.max(100, open * (1 + wave));
    const high = Math.max(open, close) * 1.005;
    const low = Math.min(open, close) * 0.995;
    const openTime = startMs + i * 3_600_000;
    out.push({
      openTime,
      closeTime: openTime + 3_599_999,
      open,
      high,
      low,
      close,
      volume: 1000 + (i === count - 1 ? 2500 : (i % 5) * 120),
      closed: true,
    });
    price = close;
  }
  return out;
}

test('GrokStore blocks ANALYSIS mode orders and rejects duplicate open/cooldown orders', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-phase2-dup-'));
  const filePath = path.join(tmpDir, 'grok-paper-state.json');
  try {
    let price = 100;
    const store = new GrokStore({
      filePath,
      tickerFetcher: async () => ({ price }),
    });
    store.start();

    // ANALYSIS mode must strictly block order execution
    await assert.rejects(
      () => store.openManualOrder({ symbol: 'BTCUSDT', side: 'LONG', notionalUsd: 500, executionMode: 'ANALYSIS' }),
      /ANALYSIS mode is read-only/i
    );

    // First PAPER order succeeds
    const { position } = await store.openManualOrder({
      symbol: 'BTCUSDT',
      side: 'LONG',
      notionalUsd: 500,
      executionMode: 'PAPER',
    });
    assert.equal(position.symbol, 'BTCUSDT');

    // Duplicate open order on same symbol + side is rejected
    await assert.rejects(
      () => store.openManualOrder({ symbol: 'BTCUSDT', side: 'LONG', notionalUsd: 500, executionMode: 'PAPER' }),
      /Duplicate order blocked/i
    );

    // Close and verify cooldown rejects immediate duplicate re-entry
    price = 101;
    await store.closePosition(position.id);
    await assert.rejects(
      () => store.openManualOrder({ symbol: 'BTCUSDT', side: 'LONG', notionalUsd: 500, executionMode: 'PAPER' }),
      /cooldown/i
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GrokStore executes 50% partial profit-taking, moves SL to breakeven, trails stop, and closes TRAILING_STOP', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-phase2-trail-'));
  const filePath = path.join(tmpDir, 'grok-paper-state.json');
  try {
    let price = 100;
    const store = new GrokStore({
      filePath,
      tickerFetcher: async () => ({ price }),
    });
    store.start();

    const { position } = await store.openManualOrder({
      symbol: 'ETHUSDT',
      side: 'LONG',
      notionalUsd: 1000,
      stopLossPct: 2,
      partialTpPct: 2,
      takeProfitPct: 10,
      trailingStopPct: 1.5,
      entryExplanation: 'Breakout above 24h high with RVOL surge',
      invalidationReason: 'Lose 24h VWAP',
    });
    const initialQty = position.qty;

    // Step 1: Hit partial TP (+2% => 102)
    price = 102.2;
    const t1 = await store.tick();
    assert.equal(t1.closed, 0);
    assert.equal(t1.state.positions.length, 1);
    const p1 = t1.state.positions[0];
    assert.equal(p1.partialTaken, true);
    assert.equal(p1.trailingActive, true);
    assert.ok(Math.abs(p1.qty - initialQty * 0.5) < 1e-8);
    assert.ok(p1.stopLossPrice >= 100.12, 'SL must move to breakeven + cost cushion');

    // Step 2: Advance peak to 106 so trailing stop rises to 106 * 0.985 = 104.41
    price = 106;
    const t2 = await store.tick();
    assert.equal(t2.closed, 0);
    assert.ok(Math.abs(t2.state.positions[0].stopLossPrice - 104.41) < 1e-4);

    // Step 3: Pull back below trailing stop => closes as TRAILING_STOP with positive net PnL
    price = 104;
    const t3 = await store.tick();
    assert.equal(t3.closed, 1);
    assert.equal(t3.state.trades.length, 1);
    const closedTrade = t3.state.trades[0];
    assert.equal(closedTrade.exitReason, 'TRAILING_STOP');
    assert.equal(closedTrade.partialTaken, true);
    assert.equal(closedTrade.entryExplanation, 'Breakout above 24h high with RVOL surge');
    assert.ok(closedTrade.netPnlUsd > 28 && closedTrade.netPnlUsd < 33, `Expected combined partial + runner net gain ~$29.81, got ${closedTrade.netPnlUsd}`);

    // Post-trade review note persists
    const reviewed = store.addTradeReview(closedTrade.id, 'Clean breakout follow-through; trailed runner properly.');
    assert.equal(reviewed.trades[0].reviewNote, 'Clean breakout follow-through; trailed runner properly.');
    assert.ok(typeof reviewed.trades[0].reviewedAt === 'number');
    assert.ok(reviewed.summary.expectancyUsd > 0);
    assert.equal(reviewed.summary.avgWinUsd > 0, true);
    assert.equal(reviewed.summary.maxConsecutiveLosses, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GrokStore enforces dailyLossLimitPct circuit breaker', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-phase2-daily-'));
  const filePath = path.join(tmpDir, 'grok-paper-state.json');
  try {
    let price = 100;
    const store = new GrokStore({
      filePath,
      tickerFetcher: async () => ({ price }),
    });
    store.updateRisk({
      dailyLossLimitPct: 0.5, // $50 cap on $10,000 equity
      dailyLossLimitUsd: 1000,
      duplicateCooldownMs: 0,
    });
    store.start();

    await store.openManualOrder({
      symbol: 'SOLUSDT',
      side: 'LONG',
      notionalUsd: 1500,
      stopLossPct: 4,
      takeProfitPct: 10,
    });

    price = 95; // triggers -4% SL (~$60+ loss > 0.5% daily cap)
    const t = await store.tick();
    assert.equal(t.closed, 1);
    assert.equal(t.state.status, 'paused');
    assert.match(t.state.pauseReason ?? '', /daily loss/i);

    await assert.rejects(
      () => store.openManualOrder({ symbol: 'BTCUSDT', side: 'LONG', notionalUsd: 500 }),
      /Daily loss limit/i
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildGrokArenaWatchlist computes catalyst score, VWAP, 24h levels, bias, and invalidation causally', () => {
  const btc = makeCandles(160, 0.002, 80_000);
  const eth = makeCandles(160, 0.0025, 3_000);
  const sol = makeCandles(160, -0.002, 150);

  const list = buildGrokArenaWatchlist({
    entries: [
      { symbol: 'BTCUSDT', source: 'synthetic', candles: btc },
      { symbol: 'ETHUSDT', source: 'synthetic', candles: eth },
      { symbol: 'SOLUSDT', source: 'synthetic', candles: sol },
    ],
    btcCandles: btc,
    equityUsd: 10_000,
  });

  assert.equal(list.length, 3);
  for (const item of list) {
    assert.ok(item.catalystScore >= 0 && item.catalystScore <= 100);
    assert.ok(item.relVol > 0);
    assert.ok(item.vwap24 !== null && item.vwap24 > 0);
    assert.ok(item.priorHigh24 !== null && item.priorLow24 !== null);
    assert.ok(['LONG', 'SHORT', 'TWO_WAY', 'NO_TRADE'].includes(item.bias));
    assert.ok(item.longTrigger.length > 0 && item.shortTrigger.length > 0);
    assert.ok(item.invalidation.length > 0);
  }
});

test('VibeUnifiedStore and GrokArenaStore maintain independent execution modes and risk configs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv3-indep-'));
  try {
    const vibe = new VibeUnifiedStore(path.join(tmpDir, 'vibe.json'));
    const grok = new GrokArenaStore(path.join(tmpDir, 'grok.json'));

    vibe.updateConfig({ executionMode: 'ANALYSIS', riskPerTradePct: 0.3 });
    assert.equal(vibe.getState().config.executionMode, 'ANALYSIS');
    assert.equal(grok.getState().config.executionMode, 'PAPER');
    assert.equal(grok.getState().config.riskPerTradePct, 0.5);

    // LIVE mode must remain locked (coerced away from LIVE) on both stores
    vibe.updateConfig({ executionMode: 'LIVE' });
    grok.updateConfig({ executionMode: 'LIVE' });
    assert.notEqual(vibe.getState().config.executionMode, 'LIVE');
    assert.notEqual(grok.getState().config.executionMode, 'LIVE');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
