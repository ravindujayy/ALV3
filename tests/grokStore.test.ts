import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import { GrokStore } from '../server/grok/grokStore.ts';

const FOUR_HOURS = 4 * 60 * 60 * 1000;

function makeCandles(signal: 'LONG' | 'NONE'): OhlcvCandle[] {
  const now = Date.now();
  const candles: OhlcvCandle[] = Array.from({ length: 240 }, (_, i) => ({
    openTime: now - (240 - i) * FOUR_HOURS,
    closeTime: now - (239 - i) * FOUR_HOURS,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 1_000,
    closed: true,
  }));

  if (signal === 'LONG') {
    candles[candles.length - 1] = {
      ...candles[candles.length - 1],
      open: 100,
      high: 115,
      low: 99,
      close: 114,
    };
  }
  return candles;
}

function makeStore(signal: 'LONG' | 'NONE') {
  const directory = mkdtempSync(path.join(tmpdir(), 'grok-store-test-'));
  const candles = makeCandles(signal);
  const store = new GrokStore({
    filePath: path.join(directory, 'state.json'),
    tickerFetcher: async () => ({ price: 114 }),
    klineFetcher: async (_symbol, interval) => {
      assert.equal(interval, '4h');
      return candles;
    },
  });

  for (const symbol of store.getPublicState().symbols) {
    if (symbol !== 'BTCUSDT') store.removeSymbol(symbol);
  }

  return {
    store,
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}

test('running Grok PAPER engine opens an internal paper position on a fresh ATR channel breakout', async () => {
  const { store, cleanup } = makeStore('LONG');
  try {
    store.start();
    const result = await store.tick();

    assert.equal(result.opened, 1);
    assert.equal(result.state.positions.length, 1);
    assert.equal(result.state.positions[0].symbol, 'BTCUSDT');
    assert.equal(result.state.positions[0].side, 'LONG');
    assert.equal(result.state.positions[0].strategyId, 'grok_atr_breakout');
    assert.equal(result.state.summary.closedTradesCount, 0);
  } finally {
    cleanup();
  }
});

test('the same closed candle cannot trigger a duplicate automatic entry', async () => {
  const { store, cleanup } = makeStore('LONG');
  try {
    store.start();
    const first = await store.tick();
    const second = await store.tick();

    assert.equal(first.opened, 1);
    assert.equal(second.opened, 0);
    assert.equal(second.state.positions.length, 1);
  } finally {
    cleanup();
  }
});

test('paused Grok engine does not open automatic PAPER entries', async () => {
  const { store, cleanup } = makeStore('LONG');
  try {
    store.start();
    store.pause('test pause');
    const result = await store.tick();

    assert.equal(result.opened, 0);
    assert.equal(result.state.positions.length, 0);
    assert.equal(result.state.status, 'paused');
  } finally {
    cleanup();
  }
});

test('no-breakout candle produces no automatic PAPER entry', async () => {
  const { store, cleanup } = makeStore('NONE');
  try {
    store.start();
    const result = await store.tick();

    assert.equal(result.opened, 0);
    assert.equal(result.state.positions.length, 0);
    assert.equal(result.state.status, 'running');
  } finally {
    cleanup();
  }
});
