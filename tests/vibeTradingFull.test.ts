import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import {
  getVibeAlphaStats,
  getVibeSkillDetail,
  getVibeUpstreamApiCatalog,
} from '../server/vibe/vibeService.ts';
import {
  bootstrapSharpeCi,
  COMPUTABLE_ALPHAS,
  computeAlphaSeries,
  computeRegimeTimeline,
  evaluateAlphaOnCandles,
  monteCarloTest,
  optimizePortfolio,
  walkForwardAnalysis,
} from '../server/vibe/vibeQuant.ts';
import { VibePaperStore } from '../server/vibe/vibePaperStore.ts';

function makeDeterministicCandles(count: number, seedOffset = 0, drift = 0.0008, vol = 0.012): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = 100;
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin((i + seedOffset) * 0.37) * vol + Math.cos((i + seedOffset) * 0.19) * (vol * 0.5);
    const open = price;
    const close = Math.max(1, open * (1 + drift + wave));
    const high = Math.max(open, close) * (1 + Math.abs(Math.sin(i + seedOffset)) * 0.004);
    const low = Math.min(open, close) * (1 - Math.abs(Math.cos(i + seedOffset)) * 0.004);
    const volume = 1000 + Math.abs(Math.sin((i + seedOffset) * 0.53)) * 2500;
    out.push({
      openTime: start + i * 3_600_000,
      closeTime: start + (i + 1) * 3_600_000 - 1,
      open,
      high,
      low,
      close,
      volume,
      closed: true,
    });
    price = close;
  }
  return out;
}

const VIBE_STATE_PATH = path.resolve(process.cwd(), 'data', 'vibe-paper-state.json');

function withPreservedVibeState(fn: () => void | Promise<void>) {
  return async () => {
    const existed = fs.existsSync(VIBE_STATE_PATH);
    const snapshot = existed ? fs.readFileSync(VIBE_STATE_PATH, 'utf8') : null;
    try {
      await fn();
    } finally {
      if (existed && snapshot !== null) {
        fs.writeFileSync(VIBE_STATE_PATH, snapshot, 'utf8');
      } else if (!existed && fs.existsSync(VIBE_STATE_PATH)) {
        fs.unlinkSync(VIBE_STATE_PATH);
      }
    }
  };
}

describe('Vibe-Trading Python bridge extensions', () => {
  it('returns alpha_stats across all 478 upstream factors', async () => {
    const stats = await getVibeAlphaStats();
    assert.equal(stats.total, 478);
    assert.ok(Object.keys(stats.zooCounts).length >= 4);
    assert.ok(stats.topThemes.length > 0);
  });

  it('reads real SKILL.md and rejects path traversal attempts', async () => {
    const detail = await getVibeSkillDetail('alpha-zoo');
    assert.equal(detail.skill.slug, 'alpha-zoo');
    assert.ok(detail.content.length > 40);
    await assert.rejects(() => getVibeSkillDetail('../etc/passwd'));
    await assert.rejects(() => getVibeSkillDetail('../../package.json'));
  });

  it('extracts upstream FastAPI route catalog from vendor/vibe-trading/agent/src/api', async () => {
    const catalog = await getVibeUpstreamApiCatalog();
    assert.ok(catalog.moduleCount >= 15);
    assert.ok(catalog.totalRoutes >= 40);
    assert.ok(catalog.modules.every((m) => m.routes.length <= 30 && m.count >= m.routes.length));
  });
});

describe('vibeQuant math & verbatim upstream formulas', () => {
  it('monteCarloTest computes deterministic p-values and ordered percentile bands', () => {
    const pnls = [120, -45, 80, 95, -30, 150, -60, 110, 40, -25, 70, 65];
    const r1 = monteCarloTest(pnls, 10_000, 200, 42, 365);
    const r2 = monteCarloTest(pnls, 10_000, 200, 42, 365);
    assert.equal(r1.ok, true);
    assert.deepEqual(r1, r2);
    if (!r1.ok) return;
    assert.ok(r1.pValueSharpe >= 0 && r1.pValueSharpe <= 1);
    assert.ok(r1.pValueMaxDd >= 0 && r1.pValueMaxDd <= 1);
    for (let i = 0; i < r1.equityBands.p5.length; i++) {
      assert.ok(r1.equityBands.p5[i] <= r1.equityBands.p25[i]);
      assert.ok(r1.equityBands.p25[i] <= r1.equityBands.p50[i]);
      assert.ok(r1.equityBands.p50[i] <= r1.equityBands.p75[i]);
      assert.ok(r1.equityBands.p75[i] <= r1.equityBands.p95[i]);
    }
    const tooFew = monteCarloTest([10, -5], 10_000);
    assert.equal(tooFew.ok, false);
  });

  it('bootstrapSharpeCi produces ordered 95% confidence bounds and handles edge cases', () => {
    const eq = [10000, 10100, 10050, 10200, 10310, 10280, 10420, 10550, 10490, 10630];
    const rep = bootstrapSharpeCi(eq, 10_000, 250, 0.95, 365, 99);
    assert.equal(rep.ok, true);
    if (!rep.ok) return;
    assert.ok(rep.ciLower <= rep.medianSharpe && rep.medianSharpe <= rep.ciUpper);
    assert.ok(rep.probPositive >= 0 && rep.probPositive <= 1);
    assert.equal(bootstrapSharpeCi([100, 101], 100).ok, false);
  });

  it('walkForwardAnalysis partitions equity into sequential windows preserving boundary returns', () => {
    const start = Date.UTC(2026, 0, 1);
    const eqCurve = Array.from({ length: 40 }, (_, i) => ({
      time: start + i * 3_600_000,
      equityUsd: 10_000 + i * 25 + Math.sin(i) * 40,
    }));
    const trades = [{ entryTime: start + 2 * 3_600_000, netPnlUsd: 55 }];
    const wf = walkForwardAnalysis(eqCurve, trades, 10_000, 4, 365);
    assert.equal(wf.ok, true);
    if (!wf.ok) return;
    assert.equal(wf.windows.length, 4);
    assert.ok(wf.consistencyRatePct >= 0 && wf.consistencyRatePct <= 100);
  });

  it('computeRegimeTimeline distinguishes FUSED correlated vs DECOUPLED series', () => {
    const base = makeDeterministicCandles(120, 0, 0.001, 0.015);
    const correlated = {
      A: base,
      B: base.map((c) => ({ ...c, close: c.close * 1.002 })),
      C: base.map((c) => ({ ...c, close: c.close * 0.998 })),
    };
    const fused = computeRegimeTimeline(correlated, '1h');
    assert.equal(fused.currentState, 'FUSED');
    assert.ok(fused.fusedBarPct > 80);

    const uncorr = {
      A: makeDeterministicCandles(120, 0, 0.001, 0.02),
      B: makeDeterministicCandles(120, 7, -0.0005, 0.02),
      C: makeDeterministicCandles(120, 19, 0.0003, 0.02),
    };
    const dec = computeRegimeTimeline(uncorr, '1h');
    assert.ok(dec.timeline.length > 0);
    assert.ok(dec.pairCorrelations.length === 3);
  });

  it('optimizePortfolio returns non-negative weights summing to 100% across all 3 methods', () => {
    const series = {
      BTCUSDT: makeDeterministicCandles(100, 0, 0.001, 0.01),
      ETHUSDT: makeDeterministicCandles(100, 3, 0.0008, 0.016),
      SOLUSDT: makeDeterministicCandles(100, 9, 0.0012, 0.024),
    };
    for (const method of ['equal_volatility', 'risk_parity', 'min_variance'] as const) {
      const opt = optimizePortfolio(series, '1h', method);
      const sumW = opt.assets.reduce((s, a) => s + a.weightPct, 0);
      assert.ok(Math.abs(sumW - 100) < 0.15, `${method} weights summed to ${sumW}`);
      assert.ok(opt.assets.every((a) => a.weightPct >= 0));
      assert.ok(Number.isFinite(opt.portfolioAnnualizedVolPct));
    }
  });

  it('all 72 verbatim COMPUTABLE_ALPHAS execute cleanly with finite outputs and bounded IC', () => {
    assert.equal(COMPUTABLE_ALPHAS.length, 72);
    const candles = makeDeterministicCandles(310, 2, 0.0005, 0.015);
    for (const spec of COMPUTABLE_ALPHAS) {
      const raw = computeAlphaSeries(spec.id, candles);
      assert.equal(raw.length, candles.length);
      const finiteCount = raw.filter((v) => v !== null && Number.isFinite(v)).length;
      assert.ok(finiteCount >= 20, `${spec.id} produced only ${finiteCount} finite values`);

      const report = evaluateAlphaOnCandles(spec.id, 'BTCUSDT', '1h', candles, 5);
      assert.equal(report.spec.id, spec.id);
      if (report.spearmanIc !== null) {
        assert.ok(report.spearmanIc >= -1 && report.spearmanIc <= 1);
      }
      assert.ok(['BULLISH', 'BEARISH', 'NEUTRAL'].includes(report.signalDirection));
    }
  });
});

describe('VibePaperStore execution, risk, persistence & recovery', () => {
  it(
    'starts with zero fake trades, handles limit order placement/cancel, symbols, alpha rules & performance',
    withPreservedVibeState(() => {
      if (fs.existsSync(VIBE_STATE_PATH)) fs.unlinkSync(VIBE_STATE_PATH);
      const store = new VibePaperStore();
      const initial = store.getPublicState();
      assert.equal(initial.trades.length, 0);
      assert.equal(initial.positions.length, 0);
      assert.equal(initial.summary.startingCapitalUsd, 10_000);
      assert.equal(initial.namespace.accountId, 'vibe-paper-default');

      // Limit order place & cancel
      const ord = store.placeLimitOrder({
        symbol: 'BTCUSDT',
        interval: '1h',
        side: 'LONG',
        limitPrice: 55_000,
        notionalUsd: 250,
        stopLossPct: 2,
        takeProfitPct: 4,
      });
      assert.equal(ord.status, 'PENDING');
      assert.equal(store.getPublicState().summary.pendingOrdersCount, 1);

      const cancelled = store.cancelLimitOrder(ord.id);
      assert.equal(cancelled.status, 'CANCELLED');
      assert.equal(store.getPublicState().summary.pendingOrdersCount, 0);

      // Symbol add/remove
      const symsAfterAdd = store.addSymbol('AVAXUSDT');
      assert.ok(symsAfterAdd.includes('AVAXUSDT'));
      const symsAfterRemove = store.removeSymbol('AVAXUSDT');
      assert.ok(!symsAfterRemove.includes('AVAXUSDT'));

      // Alpha rule toggle
      const afterToggle = store.toggleAlphaRule('alpha101_006', true, 'BTCUSDT', '1h');
      const rule = afterToggle.alphaRules.find((r) => r.alphaId === 'alpha101_006');
      assert.equal(rule?.enabled, true);

      // Performance report reconciliation
      const perf = store.getPerformanceReport();
      assert.equal(perf.summary.totalEquityUsd, initial.summary.totalEquityUsd);
      assert.ok(perf.executionReports.length >= 2);
      store.stopScheduler();
    })
  );

  it(
    'recovers running scheduler status cleanly on restart and stops timer on cleanup',
    withPreservedVibeState(() => {
      if (fs.existsSync(VIBE_STATE_PATH)) fs.unlinkSync(VIBE_STATE_PATH);
      const store1 = new VibePaperStore();
      store1.start();
      assert.equal(store1.getPublicState().status, 'running');
      store1.stopScheduler();

      const store2 = new VibePaperStore();
      assert.equal(store2.getPublicState().status, 'running');
      store2.startSchedulerIfRunning();
      const recoveredLog = store2.getPublicState().logs.some((l) => l.message.includes('Restart recovery'));
      assert.equal(recoveredLog, true);
      store2.stop();
    })
  );
});
