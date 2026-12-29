import assert from 'node:assert/strict';
import test from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import { computeGrokSignals, getGrokRuleByStrategyId } from '../server/grok/grokRules.ts';

const FOUR_HOURS = 4 * 60 * 60 * 1000;

function makeCandles(direction: 'LONG' | 'SHORT' | 'NONE'): OhlcvCandle[] {
  const now = Date.now();
  const candles: OhlcvCandle[] = Array.from({ length: 60 }, (_, i) => ({
    openTime: now - (60 - i) * FOUR_HOURS,
    closeTime: now - (59 - i) * FOUR_HOURS,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 1000,
    closed: true,
  }));

  if (direction === 'LONG') {
    candles[59] = { ...candles[59], open: 100, high: 115, low: 99, close: 114 };
  } else if (direction === 'SHORT') {
    candles[59] = { ...candles[59], open: 100, high: 101, low: 85, close: 86 };
  }
  return candles;
}

test('original ATR Channel Breakout remains the primary rule definition', () => {
  const rule = getGrokRuleByStrategyId('grok_atr_breakout');
  assert.equal(rule.name, 'Volatility-Expansion Channel Breakout');
  assert.deepEqual(rule.parameters, { channelPeriod: 20, atrPeriod: 14 });
  assert.equal(rule.defaultStopLossPct, 2.5);
  assert.equal(rule.defaultTakeProfitPct, 5);
});

test('ATR Channel Breakout detects a confirmed upside channel breakout', () => {
  const signals = computeGrokSignals('grok_atr_breakout', makeCandles('LONG'));
  assert.equal(signals.at(-1), 'LONG');
});

test('ATR Channel Breakout detects a confirmed downside channel breakout', () => {
  const signals = computeGrokSignals('grok_atr_breakout', makeCandles('SHORT'));
  assert.equal(signals.at(-1), 'SHORT');
});

test('ATR Channel Breakout does not signal before the breakout candle is present', () => {
  const candles = makeCandles('LONG').slice(0, 59);
  const signals = computeGrokSignals('grok_atr_breakout', candles);
  assert.equal(signals.at(-1), null);
});

test('EMA200-filtered strategy remains selectable and includes slope confirmation metadata', () => {
  const rule = getGrokRuleByStrategyId('grok_atr_ema200');
  assert.equal(rule.strategyId, 'grok_atr_ema200');
  assert.notEqual(rule.strategyId, 'grok_atr_breakout');
  assert.equal(rule.parameters?.emaSlopeLookback, 10);
  assert.equal(rule.parameters?.adxPeriod, 14);
  assert.equal(rule.parameters?.adxMin, 18);
  assert.equal(rule.parameters?.breakoutAtrBuffer, 0.05);
  assert.equal(rule.parameters?.riskPerTradePct, 0.5);
});


test('200-DMA + RSI(10) strategy is catalogued with stated baseline parameters', () => {
  const rule = getGrokRuleByStrategyId('grok_200dma_rsi10');
  assert.equal(rule.name, '200-DMA + RSI(10) Mean Reversion');
  assert.deepEqual(rule.parameters, {
    dmaPeriod: 200,
    rsiPeriod: 10,
    entryRsi: 30,
    exitRsi: 40,
    maxHoldBars: 10,
  });
  assert.equal(rule.category, 'HYPOTHESIS');
});

test('200-DMA + RSI(10) emits no signal before enough daily history exists', () => {
  const candles = makeCandles('LONG').slice(0, 199);
  const signals = computeGrokSignals('grok_200dma_rsi10', candles);
  assert.ok(signals.every((signal) => signal === null));
});
