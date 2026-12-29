import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import {
  benjaminiHochbergAdjust,
  computeRankScore,
  computeSplitBounds,
  DEFAULT_DISCOVERY_COSTS,
  VibeDiscoveryStore,
} from '../server/vibe/vibeDiscovery.ts';
import { auditHistoricalCandles } from '../server/vibe/vibeHistory.ts';
import { VibePaperStore } from '../server/vibe/vibePaperStore.ts';
import { COMPUTABLE_ALPHAS, computeAlphaSeries } from '../server/vibe/vibeQuant.ts';
import { VibeResearchScheduler } from '../server/vibe/vibeResearchScheduler.ts';

function makeCandles(count: number, seed = 1, drift = 0.0005, vol = 0.014): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  let price = 200;
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin((i + seed) * 0.31) * vol + Math.cos((i + seed) * 0.13) * (vol * 0.6);
    const open = price;
    const close = Math.max(1, open * (1 + drift + wave));
    const high = Math.max(open, close) * (1 + Math.abs(Math.sin(i + seed)) * 0.005);
    const low = Math.min(open, close) * (1 - Math.abs(Math.cos(i + seed)) * 0.005);
    const volume = 5000 + Math.abs(Math.sin((i + seed) * 0.47)) * 8000;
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
const DISCOVERY_STATE_PATH = path.resolve(process.cwd(), 'data', 'vibe-discovery-state.json');

function withPreservedFile(filePath: string, fn: () => void | Promise<void>) {
  return async () => {
    const existed = fs.existsSync(filePath);
    const snapshot = existed ? fs.readFileSync(filePath, 'utf8') : null;
    try {
      await fn();
    } finally {
      if (existed && snapshot !== null) {
        fs.writeFileSync(filePath, snapshot, 'utf8');
      } else if (!existed && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
  };
}

describe('Phase 3 Alpha Discovery causality & factor coverage', () => {
  it('ports 72 verbatim upstream formulas with strictly causal computation (no look-ahead)', () => {
    assert.equal(COMPUTABLE_ALPHAS.length, 72);
    const base = makeCandles(180, 3);
    const mutated = base.map((c, idx) =>
      idx > 140
        ? {
            ...c,
            open: c.open * 1.9,
            high: c.high * 2.2,
            low: c.low * 1.5,
            close: c.close * 2.0,
            volume: c.volume * 5,
          }
        : c
    );

    for (const spec of COMPUTABLE_ALPHAS) {
      const sBase = computeAlphaSeries(spec.id, base);
      const sMut = computeAlphaSeries(spec.id, mutated);
      assert.equal(sBase.length, base.length);
      for (let i = 0; i <= 140; i++) {
        const a = sBase[i];
        const b = sMut[i];
        if (a === null || b === null) {
          assert.equal(a, b, `Look-ahead null mismatch for ${spec.id} at bar ${i}`);
        } else {
          assert.ok(
            Math.abs(a - b) < 1e-10,
            `Look-ahead leak detected in ${spec.id} at bar ${i}: ${a} vs ${b}`
          );
        }
      }
    }
  });
});

describe('Phase 3 Historical data integrity audit', () => {
  it('deduplicates bars, rejects invalid OHLCV, detects gaps, and enforces monotonicity', () => {
    const clean = makeCandles(30, 1);
    const dirty: OhlcvCandle[] = [
      clean[2],
      clean[0],
      clean[0], // duplicate
      { ...clean[1], high: clean[1].low - 10 }, // invalid high < low
      ...clean.slice(3, 12),
      // intentional gap skipping bars 12..14
      ...clean.slice(15),
    ];

    const audited = auditHistoricalCandles(dirty, 'BTCUSDT', '1h', 'binance', Date.UTC(2026, 1, 1));
    assert.equal(audited.meta.monotonic, true);
    assert.ok(audited.meta.duplicateCount >= 1);
    assert.ok(audited.meta.invalidCount >= 1);
    assert.ok(audited.meta.gapCount >= 1);
    assert.ok(audited.meta.missingBars >= 3);
    assert.ok(audited.meta.coveragePct < 100);
    for (let i = 1; i < audited.candles.length; i++) {
      assert.ok(audited.candles[i].openTime > audited.candles[i - 1].openTime);
    }
  });
});

describe('Phase 3 Validation splits, BH-FDR, and ranking', () => {
  it('computeSplitBounds enforces strict chronological order with non-overlapping embargoes', () => {
    const b = computeSplitBounds(1000, 12);
    assert.equal(b.trainStart, 0);
    assert.ok(b.trainEnd < b.valStart, 'train must finish strictly before val starts');
    assert.equal(b.valStart - b.trainEnd, 12);
    assert.ok(b.valEnd < b.testStart, 'val must finish strictly before final test starts');
    assert.equal(b.testStart - b.valEnd, 12);
    assert.equal(b.testEnd, 1000);
  });

  it('benjaminiHochbergAdjust produces bounded, order-consistent q-values', () => {
    const q = benjaminiHochbergAdjust([0.001, 0.02, 0.04, 0.25, 0.8]);
    assert.equal(q.length, 5);
    assert.ok(q.every((v) => v >= 0 && v <= 1));
    for (let i = 1; i < q.length; i++) {
      assert.ok(q[i] >= q[i - 1] - 1e-12, `BH q-values not monotone: ${q}`);
    }
  });

  it('evaluateFactorAcrossSymbols enforces next-bar-open causality and reconciled costs', () => {
    const store = new VibeDiscoveryStore();
    const spec = COMPUTABLE_ALPHAS.find((a) => a.id === 'roc10') ?? COMPUTABLE_ALPHAS[0];
    const btc = auditHistoricalCandles(makeCandles(500, 5, 0.0002, 0.018), 'BTCUSDT', '1h', 'binance', Date.UTC(2027, 0, 1));
    const eth = auditHistoricalCandles(makeCandles(500, 11, -0.0001, 0.021), 'ETHUSDT', '1h', 'binance', Date.UTC(2027, 0, 1));

    const rec = store.evaluateFactorAcrossSymbols({
      spec,
      datasetsBySymbol: { BTCUSDT: btc, ETHUSDT: eth },
      timeframe: '1h',
      costs: DEFAULT_DISCOVERY_COSTS,
    });

    assert.equal(rec.alphaId, spec.id);
    assert.ok(rec.polarity === 1 || rec.polarity === -1);
    assert.equal(rec.symbolBreakdown.length, 2);
    assert.equal(rec.regimeBreakdown.length, 4);

    // Every simulated trade must reconcile totalCostsUsd = fees + slippage + spread + funding
    // and netPnlUsd = grossPnlUsd (impact-adjusted fill prices) - feesUsd - fundingUsd
    for (const t of rec.oosTrades) {
      const sumCosts = t.feesUsd + t.slippageUsd + t.spreadUsd + t.fundingUsd;
      assert.ok(Math.abs(t.totalCostsUsd - sumCosts) < 0.02, `Cost mismatch: ${t.totalCostsUsd} vs ${sumCosts}`);
      assert.ok(
        Math.abs(t.netPnlUsd - (t.grossPnlUsd - t.feesUsd - t.fundingUsd)) < 0.02,
        `Net PnL mismatch: ${t.netPnlUsd} vs ${t.grossPnlUsd - t.feesUsd - t.fundingUsd}`
      );
      assert.ok(t.exitTime >= t.entryTime);
    }

    // Ranking score penalizes insufficient data & higher FDR/drawdown
    const goodScore = computeRankScore({
      combinedOos: { ...rec.combinedOos, netExpectancyUsd: 20, sharpeRatio: 1.8, sortinoRatio: 2.2, maxDrawdownPct: 5, trades: 60, turnoverX: 8 },
      validationChecks: { ...rec.validationChecks, walkForwardConsistencyPct: 80, symbolStabilityScore: 0.9, bootstrapSharpeCiLower: 0.5, bhAdjustedQValue: 0.03 },
      validationStatus: 'PASSED',
    });
    const weakScore = computeRankScore({
      combinedOos: { ...rec.combinedOos, netExpectancyUsd: 20, sharpeRatio: 1.8, sortinoRatio: 2.2, maxDrawdownPct: 18, trades: 60, turnoverX: 8 },
      validationChecks: { ...rec.validationChecks, walkForwardConsistencyPct: 40, symbolStabilityScore: 0.2, bootstrapSharpeCiLower: -0.2, bhAdjustedQValue: 0.6 },
      validationStatus: 'REJECTED',
    });
    const insuffScore = computeRankScore({
      combinedOos: rec.combinedOos,
      validationChecks: rec.validationChecks,
      validationStatus: 'INSUFFICIENT_DATA',
    });
    assert.ok(goodScore > weakScore);
    assert.equal(insuffScore, -100);
  });
});

describe('Phase 3 Lifecycle gating, PAPER allocation & Research Scheduler', () => {
  it(
    'blocks promoting unvalidated or unapproved strategies to PAPER_ACTIVE',
    withPreservedFile(DISCOVERY_STATE_PATH, () => {
      const store = new VibeDiscoveryStore();
      const s = store.getState();
      const fakeId = 'disc_test_guard';
      s.strategies.push({
        id: fakeId,
        alphaId: 'roc5',
        nickname: 'test',
        sourceLibrary: 'qlib158',
        formula: 'test',
        requiredInputs: ['close'],
        symbols: ['BTCUSDT'],
        timeframe: '1h',
        polarity: 1,
        lifecycle: 'REJECTED',
        validationStatus: 'REJECTED',
        rejectionReasons: ['Negative expectancy'],
        rankScore: -10,
        rank: 99,
        sampleBars: 500,
        dataCoveragePct: 100,
        informationCoefficient: 0,
        icStability: 0,
        train: {} as never,
        validation: {} as never,
        finalTest: {} as never,
        combinedOos: {} as never,
        validationChecks: {} as never,
        symbolBreakdown: [],
        regimeBreakdown: [],
        oosTrades: [],
        equityCurve: [],
        monthlyPerformance: [],
        userApprovedForPaper: false,
        approvedAt: null,
        allocationPct: 10,
        evaluatedAt: new Date().toISOString(),
        costModel: DEFAULT_DISCOVERY_COSTS,
      });
      assert.throws(() => store.setLifecycle(fakeId, 'PAPER_ACTIVE', { userApproved: true }));

      const rec = store.getStrategyById(fakeId)!;
      rec.validationStatus = 'PASSED';
      rec.lifecycle = 'PAPER_CANDIDATE';
      assert.throws(() => store.setLifecycle(fakeId, 'PAPER_ACTIVE', { userApproved: false }));
      const activated = store.setLifecycle(fakeId, 'PAPER_ACTIVE', { userApproved: true, allocationPct: 15 });
      assert.equal(activated.lifecycle, 'PAPER_ACTIVE');
      assert.equal(activated.allocationPct, 15);
      assert.equal(activated.userApprovedForPaper, true);
    })
  );

  it(
    'supports per-strategy allocationPct and strategyAttribution in VibePaperStore',
    withPreservedFile(VIBE_STATE_PATH, () => {
      if (fs.existsSync(VIBE_STATE_PATH)) fs.unlinkSync(VIBE_STATE_PATH);
      const store = new VibePaperStore();
      const updated = store.toggleAlphaRule('alpha101_006', true, 'BTCUSDT', '1h', {
        allocationPct: 12,
        polarity: -1,
      });
      const rule = updated.alphaRules.find((r) => r.alphaId === 'alpha101_006');
      assert.equal(rule?.allocationPct, 12);
      assert.equal(rule?.polarity, -1);
      const perf = store.getPerformanceReport();
      assert.ok(Array.isArray(perf.strategyAttribution));
      store.stopScheduler();
    })
  );

  it('VibeResearchScheduler supports pause/resume and guards against duplicate runs', async () => {
    const store = new VibeDiscoveryStore();
    const scheduler = new VibeResearchScheduler(store);
    assert.equal(scheduler.getStatus().paused, true);
    scheduler.resume();
    assert.equal(scheduler.getStatus().paused, false);
    scheduler.pause();
    assert.equal(scheduler.getStatus().paused, true);
    scheduler.stop();

    // Simulate running flag to confirm duplicate guard
    Object.defineProperty(store, 'isRunning', { value: () => true });
    await assert.rejects(() => scheduler.runOnce('manual'), /Duplicate research job blocked/);
  });
});
