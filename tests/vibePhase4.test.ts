import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import { fetchBinancePageWithRetry } from '../server/vibe/vibeHistory.ts';
import {
  computePhase4SplitBounds,
  freezeHoldoutWindow,
  loadHoldoutRegistry,
  overlapsConsumedRange,
  PHASE3_CONSUMED_END_MS,
  PHASE3_CONSUMED_START_MS,
} from '../server/vibe/vibeHoldout.ts';
import { classifyRegimesCausal } from '../server/vibe/vibePhase4.ts';
import { COMPUTABLE_ALPHAS, computeAlphaSeries } from '../server/vibe/vibeQuant.ts';

function makeCandles(count: number, stepMs = 3_600_000, startMs = Date.UTC(2024, 0, 1)): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = 30_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.08) * 0.015 + (i % 100 < 50 ? 0.002 : -0.0018);
    const open = price;
    const close = Math.max(100, open * (1 + wave));
    const high = Math.max(open, close) * 1.006;
    const low = Math.min(open, close) * 0.994;
    out.push({
      openTime: startMs + i * stepMs,
      closeTime: startMs + (i + 1) * stepMs - 1,
      open,
      high,
      low,
      close,
      volume: 1000 + (i % 20) * 150,
      closed: true,
    });
    price = close;
  }
  return out;
}

const REGISTRY_PATH = path.resolve(process.cwd(), 'data', 'vibe-holdout-registry.json');

describe('Phase 4 Deep History retry/backoff & Holdout quarantine', () => {
  it('retries HTTP 429 rate-limit responses with backoff and succeeds cleanly', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls++;
      if (calls < 3) {
        return new Response('rate limit', { status: 429, headers: { 'retry-after': '0' } });
      }
      const row = [1700000000000, '100', '105', '99', '102', '50', 1700003599999];
      return new Response(JSON.stringify([row]), { status: 200 });
    };
    const res = await fetchBinancePageWithRetry({
      symbol: 'BTCUSDT',
      interval: '1h',
      limit: 10,
      host: 'api.binance.com',
      maxRetries: 3,
      baseBackoffMs: 5,
      fetchImpl: mockFetch,
    });
    assert.equal(calls, 3);
    assert.equal(res.retries, 2);
    assert.equal(res.candles.length, 1);
    assert.equal(res.candles[0].close, 102);
  });

  it('quarantines Phase 3 consumed 1h range and blocks reusing it as an untouched holdout', () => {
    const existed = fs.existsSync(REGISTRY_PATH);
    const snap = existed ? fs.readFileSync(REGISTRY_PATH, 'utf8') : null;
    try {
      const reg = loadHoldoutRegistry();
      assert.ok(reg.consumedRanges.some((c) => c.id === 'consumed_phase3_1h'));
      const conflict = overlapsConsumedRange(
        reg,
        PHASE3_CONSUMED_START_MS + 3_600_000,
        PHASE3_CONSUMED_END_MS - 3_600_000,
        '1h'
      );
      assert.ok(conflict !== null);

      assert.throws(() =>
        freezeHoldoutWindow({
          timeframe: '1h',
          startMs: PHASE3_CONSUMED_START_MS,
          endMs: PHASE3_CONSUMED_END_MS,
          note: 'should fail',
        })
      );

      // Split geometry excludes consumed Phase 3 bars and keeps strict embargo separation
      const start = Date.UTC(2026, 9, 1);
      const times = Array.from({ length: 1800 }, (_, i) => start + i * 3_600_000);
      const bounds = computePhase4SplitBounds(times, '1h', 24);
      assert.ok(bounds.quarantinedStart !== null);
      assert.ok(bounds.trainEnd < bounds.valStart);
      assert.equal(bounds.valStart - bounds.trainEnd, 24);
      assert.ok(bounds.valEnd < bounds.holdoutStart);
      assert.equal(bounds.holdoutStart - bounds.valEnd, 24);
      assert.ok(bounds.holdoutEnd <= bounds.quarantinedStart);
    } finally {
      if (existed && snap !== null) fs.writeFileSync(REGISTRY_PATH, snap, 'utf8');
      else if (!existed && fs.existsSync(REGISTRY_PATH)) fs.unlinkSync(REGISTRY_PATH);
    }
  });
});

describe('Phase 4 7-regime classification & 72-factor causality', () => {
  it('classifies all 7 regimes causally with zero look-ahead', () => {
    const base = makeCandles(320);
    const mutated = base.map((c, idx) =>
      idx > 220
        ? { ...c, open: c.open * 1.8, high: c.high * 1.9, low: c.low * 1.5, close: c.close * 1.85 }
        : c
    );
    const rBase = classifyRegimesCausal(base, 24, 24);
    const rMut = classifyRegimesCausal(mutated, 24, 24);
    assert.equal(rBase.length, base.length);
    for (let i = 0; i <= 220; i++) {
      assert.deepEqual(rBase[i], rMut[i], `Regime look-ahead leak at bar ${i}`);
    }
    const trends = new Set(rBase.map((x) => x.trend));
    const vols = new Set(rBase.map((x) => x.vol));
    assert.ok(trends.size >= 3);
    assert.ok(vols.has('HIGH_VOL') && vols.has('LOW_VOL'));
  });

  it('all 28 newly ported Phase 4 formulas compute finite values causally', () => {
    assert.equal(COMPUTABLE_ALPHAS.length, 72);
    const base = makeCandles(320);
    const mutated = base.map((c, idx) =>
      idx > 280
        ? { ...c, open: c.open * 2.1, high: c.high * 2.4, low: c.low * 1.6, close: c.close * 2.2, volume: c.volume * 4 }
        : c
    );
    for (const spec of COMPUTABLE_ALPHAS) {
      const a = computeAlphaSeries(spec.id, base);
      const b = computeAlphaSeries(spec.id, mutated);
      assert.equal(a.length, base.length);
      const finiteCount = a.filter((x) => x !== null && Number.isFinite(x)).length;
      assert.ok(finiteCount >= 10, `${spec.id} yielded only ${finiteCount} finite values`);
      for (let i = 0; i <= 280; i++) {
        if (a[i] === null || b[i] === null) assert.equal(a[i], b[i], `null mismatch ${spec.id} @ ${i}`);
        else assert.ok(Math.abs(a[i]! - b[i]!) < 1e-9, `look-ahead leak ${spec.id} @ ${i}`);
      }
    }
  });
});
