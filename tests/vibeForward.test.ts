import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import {
  computeCandidateSignalSeries,
  evaluateConfigIntegrity,
  VibeForwardShadowStore,
} from '../server/vibe/vibeForwardShadow.ts';

const SHADOW_PATH = path.resolve(process.cwd(), 'data', 'vibe-forward-shadow-state.json');

function withPreservedShadow(fn: () => void | Promise<void>) {
  return async () => {
    const existed = fs.existsSync(SHADOW_PATH);
    const snap = existed ? fs.readFileSync(SHADOW_PATH, 'utf8') : null;
    try {
      await fn();
    } finally {
      if (existed && snap !== null) fs.writeFileSync(SHADOW_PATH, snap, 'utf8');
      else if (!existed && fs.existsSync(SHADOW_PATH)) fs.unlinkSync(SHADOW_PATH);
    }
  };
}

function makeCandles(count: number, stepMs: number, endCloseMs: number): OhlcvCandle[] {
  const start = endCloseMs - count * stepMs + 1;
  const out: OhlcvCandle[] = [];
  let px = 40_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.25) * 0.015 + Math.cos(i * 0.09) * 0.008;
    const open = px;
    const close = Math.max(100, open * (1 + wave));
    out.push({
      openTime: start + i * stepMs,
      closeTime: start + (i + 1) * stepMs - 1,
      open,
      high: Math.max(open, close) * 1.005,
      low: Math.min(open, close) * 0.995,
      close,
      volume: 1500 + (i % 15) * 200,
      closed: true,
    });
    px = close;
  }
  return out;
}

describe('Phase 5 Prospective Forward PAPER Validation', () => {
  it(
    'initializes isolated vibe-forward-shadow account with 3 frozen hashed Phase 4 configs',
    withPreservedShadow(() => {
      if (fs.existsSync(SHADOW_PATH)) fs.unlinkSync(SHADOW_PATH);
      const store = new VibeForwardShadowStore();
      const view = store.getPublicView();
      assert.equal(view.namespace.accountId, 'vibe-forward-shadow');
      assert.equal(view.namespace.mode, 'PAPER');
      assert.equal(view.candidates.length, 3);

      const ids = view.candidates.map((c) => c.config.id);
      assert.ok(ids.includes('fwd_4h_alpha101_035'));
      assert.ok(ids.includes('fwd_4h_academic_carhart_mom'));
      assert.ok(ids.includes('fwd_1h_combo_vol_confirm'));

      const c1 = view.candidates.find((c) => c.config.id === 'fwd_4h_alpha101_035')!.config;
      const c2 = view.candidates.find((c) => c.config.id === 'fwd_4h_academic_carhart_mom')!.config;
      const c3 = view.candidates.find((c) => c.config.id === 'fwd_1h_combo_vol_confirm')!.config;
      assert.equal(c1.polarity, -1);
      assert.equal(c2.polarity, 1);
      assert.equal(c3.kind, 'COMBINATION');
      assert.deepEqual(c3.components, ['alpha101_024', 'qlib158_vma20']);

      for (const c of view.candidates) {
        assert.equal(evaluateConfigIntegrity(c.config as never), true);
        assert.equal(c.metrics.status, 'OBSERVING');
        assert.equal(c.metrics.winRatePct, null); // suppressed until sample >= 10
        assert.equal(c.metrics.statisticallyMeaningful, false);
      }

      // Tampering with config polarity fails SHA-256 check
      assert.equal(evaluateConfigIntegrity({ ...c1, polarity: 1 }), false);

      // Approval blocked while OBSERVING
      assert.throws(() => store.approveCandidateForTransfer(c1.id, true));
      store.stop();
    })
  );

  it(
    'enforces forward-only barrier, duplicate prevention, baselines, pause/resume & restart recovery',
    withPreservedShadow(async () => {
      if (fs.existsSync(SHADOW_PATH)) fs.unlinkSync(SHADOW_PATH);
      const store = new VibeForwardShadowStore();

      // Pre-freeze bars: must NOT trigger forward signals or trades
      const oldEnd = Date.now() - 8 * 3_600_000;
      const preRes = await store.runTick(async (_sym, tf) =>
        makeCandles(320, tf === '4h' ? 4 * 3_600_000 : 3_600_000, oldEnd)
      );
      assert.equal(preRes.signalsAdded, 0);
      assert.equal(preRes.tradesClosed, 0);

      // Post-freeze closed bar: evaluate twice to verify duplicate prevention
      const freshEnd = Date.now() + 60_000;
      const freshLoader = async (_sym: string, tf: '1h' | '4h' | '15m' | '1d' | '1m' | '3m' | '5m') =>
        makeCandles(320, tf === '4h' ? 4 * 3_600_000 : 3_600_000, freshEnd);
      const first = await store.runTick(freshLoader);
      const second = await store.runTick(freshLoader);
      assert.equal(second.signalsAdded, 0, 'Duplicate closed bar must not re-fire signals');
      assert.ok(first.errors.length === 0);

      // Baselines populated
      const view = store.getPublicView();
      assert.equal(view.baselines.length, 3);
      assert.equal(view.baselines[2].id, 'CASH_BASELINE');
      assert.equal(view.baselines[2].equityUsd, 10_000);

      // Pause/resume persistence & restart recovery
      store.pause();
      assert.equal(store.getPublicView().paused, true);
      const reloaded = new VibeForwardShadowStore();
      assert.equal(reloaded.getPublicView().paused, true);
      reloaded.resume();
      assert.equal(reloaded.getPublicView().paused, false);
      reloaded.stop();
      store.stop();
    })
  );

  it('computes causal forward signals for all 3 frozen configs with zero look-ahead', () => {
    const store = new VibeForwardShadowStore();
    const view = store.getPublicView();
    const base = makeCandles(340, 4 * 3_600_000, Date.now());
    const mutated = base.map((c, idx) =>
      idx > 300 ? { ...c, open: c.open * 1.9, high: c.high * 2.1, low: c.low * 1.5, close: c.close * 2.0 } : c
    );
    for (const c of view.candidates) {
      const sA = computeCandidateSignalSeries(c.config as never, base);
      const sB = computeCandidateSignalSeries(c.config as never, mutated);
      for (let i = 0; i <= 300; i++) {
        if (sA[i] === null || sB[i] === null) assert.equal(sA[i], sB[i]);
        else assert.ok(Math.abs(sA[i]! - sB[i]!) < 1e-9, `Look-ahead in ${c.config.id} @ ${i}`);
      }
    }
    store.stop();
  });

  it(
    'tracks monitoring telemetry, dedup prevention, missed gaps, baseline DD, and non-retrospective anchors',
    withPreservedShadow(async () => {
      if (fs.existsSync(SHADOW_PATH)) fs.unlinkSync(SHADOW_PATH);
      const store = new VibeForwardShadowStore();

      // Tick 1: first post-freeze closed candle anchors buyHoldAnchors
      const step4h = 4 * 3_600_000;
      const step1h = 3_600_000;
      const t0 = Date.now() + 60_000;
      const seriesT0 = (tf: '1h' | '4h' | '15m' | '1d' | '1m' | '3m' | '5m') =>
        makeCandles(320, tf === '4h' ? step4h : step1h, t0);

      await store.runTick(async (_sym, tf) => seriesT0(tf));
      const raw1 = JSON.parse(fs.readFileSync(SHADOW_PATH, 'utf8'));
      const origAnchorTs = raw1.buyHoldAnchors.BTCUSDT.timestamp;
      const origAnchorPrice = raw1.buyHoldAnchors.BTCUSDT.price;
      const v1 = store.getPublicView();
      assert.ok(v1.monitoring.lastHeartbeatAt !== null);
      assert.ok(v1.monitoring.lastDataRefreshAt !== null);
      assert.equal(v1.monitoring.configHashesValid, true);
      assert.equal(v1.monitoring.duplicateProcessingCount, 0);
      assert.ok(v1.monitoring.lastProcessedCandle.length === 8); // 4 symbols × 2 timeframes
      assert.ok(v1.monitoring.nextExpectedCandleClose['1h']);
      assert.ok(v1.monitoring.nextExpectedCandleClose['4h']);

      // Tick 2: exact same closed candle must increment duplicatePreventedCount and keep duplicateProcessingCount === 0
      await store.runTick(async (_sym, tf) => seriesT0(tf));
      const v2 = store.getPublicView();
      assert.equal(v2.monitoring.duplicateProcessingCount, 0);
      assert.ok(v2.monitoring.duplicatePreventedCount > 0);

      // Tick 3: skip 2 intermediate 1h bars and drop close prices by 10% -> must detect gap & track BH drawdown without altering anchors
      const tGap = t0 + 3 * step1h;
      await store.runTick(async (_sym, tf) => {
        const step = tf === '4h' ? step4h : step1h;
        const base = makeCandles(319, step, t0);
        const last = base[base.length - 1];
        const gapBar: OhlcvCandle = {
          openTime: last.openTime + (tf === '1h' ? 3 * step : step),
          closeTime: tf === '1h' ? tGap : last.closeTime + step,
          open: last.close * 0.9,
          high: last.close * 0.91,
          low: last.close * 0.89,
          close: last.close * 0.9,
          volume: 2000,
          closed: true,
        };
        return [...base, gapBar];
      });
      const raw3 = JSON.parse(fs.readFileSync(SHADOW_PATH, 'utf8'));
      assert.equal(raw3.buyHoldAnchors.BTCUSDT.timestamp, origAnchorTs, 'Buy-and-hold anchor timestamp must never recalculate');
      assert.equal(raw3.buyHoldAnchors.BTCUSDT.price, origAnchorPrice, 'Buy-and-hold anchor price must never recalculate');

      const v3 = store.getPublicView();
      assert.ok(v3.monitoring.missedOrDelayedCandleCount >= 2, 'Must count missed intermediate closed bars');
      const bh = v3.baselines.find((b) => b.id === 'BUY_AND_HOLD')!;
      assert.ok(bh.maxDrawdownPct > 0, 'BUY_AND_HOLD must track real drawdown instead of hardcoded 0');

      // Sample-size suppression stays enforced below 10 completed trades
      for (const c of v3.candidates) {
        if (c.metrics.completedTrades < 10) {
          assert.equal(c.metrics.winRatePct, null);
          assert.equal(c.metrics.profitFactor, null);
          assert.equal(c.metrics.sharpeRatio, null);
          assert.equal(c.metrics.sortinoRatio, null);
          assert.equal(c.metrics.ciLower, null);
        }
      }

      // Restart recovery increments recoveryEventCount and persists monitoring state
      const beforeRec = v3.monitoring.recoveryEventCount;
      const reloaded = new VibeForwardShadowStore();
      reloaded.startSchedulerIfActive();
      const v4 = reloaded.getPublicView();
      assert.equal(v4.monitoring.recoveryEventCount, beforeRec + 1);
      assert.equal(v4.monitoring.missedOrDelayedCandleCount, v3.monitoring.missedOrDelayedCandleCount);
      reloaded.stop();
      store.stop();
    })
  );

  it('enforces shadow isolation, freshness cap, and unchanged frozen SHA-256 hashes on disk', () => {
    const rawSrc = fs.readFileSync(path.resolve(process.cwd(), 'server', 'vibe', 'vibeForwardShadow.ts'), 'utf8');
    const codeOnly = rawSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!codeOnly.includes('vibePaperStore'), 'Shadow must never import vibePaperStore');
    assert.ok(!codeOnly.includes('vibe-paper-default'), 'Shadow must never touch vibe-paper-default');
    assert.ok(!codeOnly.includes('liveManager'), 'Shadow must never import liveManager');
    assert.ok(!codeOnly.includes('arb-lab-state'), 'Shadow must never touch Arbitrage state');
    assert.ok(codeOnly.includes('maxCacheAgeMs'), 'Forward tick must pass short maxCacheAgeMs for fresh Binance candles');
    assert.ok(codeOnly.includes('entryTime: bar.closeTime'), 'Entry timestamp must use closed bar closeTime');

    if (fs.existsSync(SHADOW_PATH)) {
      const store = new VibeForwardShadowStore();
      const view = store.getPublicView();
      assert.equal(view.monitoring.configHashesValid, true);
      const expectedPrefixes: Record<string, string> = {
        fwd_4h_alpha101_035: '13aa0d26f4091f71',
        fwd_4h_academic_carhart_mom: 'f4d84852b428ce39',
        fwd_1h_combo_vol_confirm: '03101f578c36cb00',
      };
      for (const c of view.candidates) {
        assert.ok(
          c.config.configHashSha256.startsWith(expectedPrefixes[c.config.id]),
          `Frozen SHA-256 altered for ${c.config.id}`
        );
      }
      store.stop();
    }
  });
});
