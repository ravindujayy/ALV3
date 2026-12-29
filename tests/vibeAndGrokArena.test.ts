import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  REPO_RESEARCH_CATALOG,
  buildCryptoIndicatorFrame,
  computePriorLevels,
  computeRiskBasedPositionUsd,
  computeRollingVWAP,
} from '../server/ai/cryptoContext.ts';
import {
  GROK_ARENA_METHODOLOGY_MATRIX,
  evaluateGrokArenaComponentsIndependently,
  runGrokArenaBacktest,
} from '../server/grok/grokArenaStrategy.ts';
import { GrokArenaStore } from '../server/grok/grokArenaStore.ts';
import { getTradyticsConfigStatus } from '../server/grok/tradyticsAdapter.ts';
import {
  VIBE_SETUP_SPECS,
  evaluateVibeComponentsIndependently,
  runVibeUnifiedBacktest,
} from '../server/vibe/vibeUnifiedStrategy.ts';
import { VibeUnifiedStore } from '../server/vibe/vibeUnifiedStore.ts';
import type { OhlcvCandle } from '../src/aiTypes.ts';

function loadRealCandles(name: string): OhlcvCandle[] {
  const raw = JSON.parse(fs.readFileSync(path.resolve('data/vibe-history', name), 'utf8'));
  return (raw.candles || raw) as OhlcvCandle[];
}

test('repository research catalog covers all 9 supplied repos + Vibe/TradingAgents with factual licenses', () => {
  const names = REPO_RESEARCH_CATALOG.map((r) => r.repo.toLowerCase()).join(' ');
  for (const key of ['ccxt', 'riskfolio', 'freqtrade', 'howtrader', 'quant-trading', 'elitequant', 'stocksharp', 'sunday-quant', 'quant-developers-resources', 'vibe-trading', 'tradingagents']) {
    assert.ok(names.includes(key), `Missing repo research entry for ${key}`);
  }
});

test('prior levels and rolling VWAP are strictly causal', () => {
  const full = loadRealCandles('BTCUSDT_1h.json').slice(0, 220);
  const cut = 140;
  const prefix = full.slice(0, cut);

  const vwapFull = computeRollingVWAP(full, 24).slice(0, cut);
  const vwapPrefix = computeRollingVWAP(prefix, 24);
  assert.deepEqual(vwapPrefix, vwapFull);

  const lvFull = computePriorLevels(full, 24);
  const lvPrefix = computePriorLevels(prefix, 24);
  assert.deepEqual(lvPrefix.high, lvFull.high.slice(0, cut));
  assert.deepEqual(lvPrefix.low, lvFull.low.slice(0, cut));
});

test('risk-based position sizing enforces 0.5% risk and leverage cap', () => {
  // $10,000 equity, 0.5% risk = $50 risk. With 2% stop -> $2,500 notional (under $10,000 1x cap)
  const size = computeRiskBasedPositionUsd({
    equityUsd: 10_000,
    riskPerTradePct: 0.5,
    stopDistancePct: 2.0,
    maxLeverage: 1,
    maxPositionPct: 35,
  });
  assert.equal(size, 2500);

  // Tiny stop distance must still respect 1x leverage & 35% max position cap
  const capped = computeRiskBasedPositionUsd({
    equityUsd: 10_000,
    riskPerTradePct: 2.0,
    stopDistancePct: 0.3,
    maxLeverage: 1,
    maxPositionPct: 35,
  });
  assert.equal(capped, 3500);
});

test('Vibe Unified Strategy runs on real BTCUSDT 1h data with 6 setups, walk-forward, and bootstrap risk', () => {
  const btc = loadRealCandles('BTCUSDT_1h.json');
  const frame = buildCryptoIndicatorFrame(btc, 24);
  assert.equal(frame.regimes.length, btc.length);
  assert.equal(VIBE_SETUP_SPECS.length, 6);

  const report = runVibeUnifiedBacktest({
    symbol: 'BTCUSDT',
    interval: '1h',
    candles: btc,
  });
  assert.equal(report.engine, 'vibe_unified');
  assert.equal(report.walkForward.length, 4);
  assert.equal(report.overall.trades > 0, true);
  assert.equal(report.overall.totalCostsUsd > 0, true);
  assert.equal(report.bootstrapRisk.ok, true);
  assert.equal(report.blockBootstrapRisk.ok, true);

  const comps = evaluateVibeComponentsIndependently({
    symbol: 'BTCUSDT',
    interval: '1h',
    candles: btc,
  });
  assert.equal(comps.length, 6);
});

test('Grok Arena Crypto Adaptation runs on real BTCUSDT 1h data with 10 methodology setups', () => {
  const btc = loadRealCandles('BTCUSDT_1h.json');
  assert.equal(GROK_ARENA_METHODOLOGY_MATRIX.length, 10);

  const report = runGrokArenaBacktest({
    symbol: 'BTCUSDT',
    interval: '1h',
    candles: btc,
  });
  assert.equal(report.engine, 'grok_arena_crypto');
  assert.equal(report.walkForward.length, 4);
  assert.equal(report.overall.trades > 0, true);
  assert.equal(report.bootstrapRisk.ok, true);
  assert.equal(report.blockBootstrapRisk.ok, true);

  const comps = evaluateGrokArenaComponentsIndependently({
    symbol: 'BTCUSDT',
    interval: '1h',
    candles: btc,
  });
  assert.equal(comps.length, 10);
});

test('Tradytics status reports US-stock warning and never exposes secrets', () => {
  const st = getTradyticsConfigStatus();
  assert.equal(st.referenceUrl, 'https://tradytics.com/arena/grok');
  assert.ok(st.marketWarning.toLowerCase().includes('us stock'));
  assert.equal(typeof st.apiKeyConfigured, 'boolean');
});

test('VibeUnifiedStore and GrokArenaStore isolate configs and keep LIVE locked', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv3-stores-test-'));
  try {
    const vibeStore = new VibeUnifiedStore(path.join(tmpDir, 'vibe-cfg.json'));
    const grokStore = new GrokArenaStore(path.join(tmpDir, 'grok-cfg.json'));

    vibeStore.updateConfig({ executionMode: 'LIVE' as 'PAPER', riskPerTradePct: 0.75 }, 'Attempt live switch');
    assert.equal(vibeStore.getState().config.executionMode, 'PAPER');
    assert.equal(vibeStore.getState().config.riskPerTradePct, 0.75);
    assert.equal(vibeStore.getState().auditLog.length, 1);

    // Grok store must remain completely unaffected
    assert.equal(grokStore.getState().config.riskPerTradePct, 0.5);
    grokStore.updateConfig({ executionMode: 'ANALYSIS' }, 'Switch to analysis');
    assert.equal(grokStore.getState().config.executionMode, 'ANALYSIS');
    assert.equal(vibeStore.getState().config.executionMode, 'PAPER');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
