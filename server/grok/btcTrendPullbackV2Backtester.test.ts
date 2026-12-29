import test from 'node:test';
import assert from 'node:assert/strict';
import type { OhlcvCandle } from '../../src/aiTypes.ts';
import { runBtcTrendPullbackV2Backtest } from './btcTrendPullbackV2Backtester.ts';

function risingCandles(count = 260): OhlcvCandle[] {
  return Array.from({ length: count }, (_, i) => {
    const open = 100 + i * 0.1;
    const close = open + 0.05;
    return {
      openTime: Date.UTC(2026, 0, 1) + i * 60 * 60 * 1000,
      closeTime: Date.UTC(2026, 0, 1) + (i + 1) * 60 * 60 * 1000 - 1,
      open,
      high: close + 0.05,
      low: open - 0.05,
      close,
      volume: 100,
      closed: true,
    };
  });
}

test('BTC trend-pullback replay returns a valid no-signal report and includes zero-trade months', () => {
  const report = runBtcTrendPullbackV2Backtest({ candles: risingCandles() });
  assert.equal(report.status, 'RESEARCH_ONLY');
  assert.equal(report.candleCount, 260);
  assert.equal(report.trades, 0);
  assert.equal(report.netPnlUsd, 0);
  assert.equal(report.endingCapitalUsd, 10_000);
  assert.equal(report.monthly.length, 1);
  assert.equal(report.monthly[0].trades, 0);
  assert.equal(report.monthly[0].netPnlUsd, 0);
});

test('BTC trend-pullback replay rejects insufficient warm-up history', () => {
  assert.throws(
    () => runBtcTrendPullbackV2Backtest({ candles: risingCandles(249) }),
    /At least 250 closed candles/
  );
});

test('BTC trend-pullback replay rejects duplicate or out-of-order candles', () => {
  const candles = risingCandles();
  candles[120] = { ...candles[120], openTime: candles[119].openTime };
  assert.throws(
    () => runBtcTrendPullbackV2Backtest({ candles }),
    /strictly chronological/
  );
});

test('BTC trend-pullback replay rejects invalid OHLCV values', () => {
  const candles = risingCandles();
  candles[100] = { ...candles[100], low: candles[100].high + 1 };
  assert.throws(
    () => runBtcTrendPullbackV2Backtest({ candles }),
    /Invalid OHLCV candle/
  );
});
