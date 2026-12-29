import type { BacktestResult, MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { runMonteCarloRisk, type MonteCarloRiskReport } from '../ai/monteCarloRisk.ts';
import { computeExtraAlphaSeries, EXTRA_COMPUTABLE_ALPHAS } from './vibeExtraAlphas.ts';
import { computeExtraAlphaSeries2, EXTRA_COMPUTABLE_ALPHAS_2 } from './vibeExtraAlphas2.ts';

// ---------------------------------------------------------------------------
// Seeded PRNG (deterministic Mulberry32) for reproducible Monte Carlo / Bootstrap
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

function stdPop(arr: number[]): number {
  if (arr.length === 0) return 0;
  const m = mean(arr);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - m;
    sum += d * d;
  }
  return Math.sqrt(sum / arr.length);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function sharpeOfReturns(returns: number[], barsPerYear: number): number {
  const s = stdPop(returns);
  if (s <= 1e-12) return 0;
  return (mean(returns) / s) * Math.sqrt(barsPerYear);
}

export function barsPerYearForInterval(interval: MarketInterval): number {
  switch (interval) {
    case '1m':
      return 365 * 24 * 60;
    case '5m':
      return 365 * 24 * 12;
    case '15m':
      return 365 * 24 * 4;
    case '1h':
      return 365 * 24;
    case '4h':
      return 365 * 6;
    case '1d':
      return 365;
    default:
      return 365;
  }
}

// ---------------------------------------------------------------------------
// Upstream validation.py parity: Monte Carlo, Bootstrap Sharpe CI, Walk-Forward
// ---------------------------------------------------------------------------
export interface MonteCarloReport {
  ok: true;
  actualSharpe: number;
  actualMaxDdPct: number;
  pValueSharpe: number;
  pValueMaxDd: number;
  simulatedSharpeMean: number;
  simulatedSharpeStd: number;
  simulatedSharpeP5: number;
  simulatedSharpeP95: number;
  nSimulations: number;
  nTrades: number;
  equityBands: {
    steps: number[];
    initialCapital: number;
    actual: number[];
    p5: number[];
    p25: number[];
    p50: number[];
    p75: number[];
    p95: number[];
  };
}

export interface BootstrapReport {
  ok: true;
  observedSharpe: number;
  ciLower: number;
  ciUpper: number;
  medianSharpe: number;
  probPositive: number;
  confidence: number;
  nBootstrap: number;
  nObservations: number;
}

export interface WalkForwardWindow {
  window: number;
  startTime: number;
  endTime: number;
  returnPct: number;
  sharpe: number;
  maxDdPct: number;
  trades: number;
  winRatePct: number;
}

export interface WalkForwardReport {
  ok: true;
  analysisType: 'window_consistency';
  nWindows: number;
  windows: WalkForwardWindow[];
  profitableWindows: number;
  consistencyRatePct: number;
  returnMeanPct: number;
  returnStdPct: number;
  sharpeMean: number;
  sharpeStd: number;
}

export interface ValidationError {
  ok: false;
  error: string;
}

export interface FullValidationReport {
  sourceParity: 'vendor/vibe-trading/agent/backtest/validation.py';
  barsPerYear: number;
  generatedAt: string;
  monteCarlo: MonteCarloReport | ValidationError;
  bootstrapRisk: MonteCarloRiskReport | ValidationError;
  blockBootstrapRisk: MonteCarloRiskReport | ValidationError;
  bootstrapSharpe: BootstrapReport | ValidationError;
  walkForward: WalkForwardReport | ValidationError;
}

function pathMetrics(
  pnls: number[],
  initialCapital: number,
  barsPerYear: number
): { sharpe: number; maxDd: number; equity: number[] } | null {
  const equity: number[] = [initialCapital];
  let cur = initialCapital;
  for (let i = 0; i < pnls.length; i++) {
    cur += pnls[i];
    if (!Number.isFinite(cur) || cur <= 0) return null;
    equity.push(cur);
  }
  const returns: number[] = [];
  for (let i = 1; i < equity.length; i++) {
    const prev = equity[i - 1];
    returns.push(prev > 0 ? (equity[i] - prev) / prev : 0);
  }
  let peak = equity[0];
  let minDd = 0;
  for (let i = 0; i < equity.length; i++) {
    if (equity[i] > peak) peak = equity[i];
    const dd = peak > 0 ? (equity[i] - peak) / peak : 0;
    if (dd < minDd) minDd = dd;
  }
  return { sharpe: sharpeOfReturns(returns, barsPerYear), maxDd: minDd, equity };
}

export function monteCarloTest(
  tradePnls: number[],
  initialCapital: number,
  nSimulations = 500,
  seed = 42,
  barsPerYear = 365
): MonteCarloReport | ValidationError {
  if (tradePnls.length < 3) return { ok: false, error: 'Need at least 3 completed trades for Monte Carlo.' };
  if (!Number.isFinite(initialCapital) || initialCapital <= 0) {
    return { ok: false, error: 'Initial capital must be positive and finite.' };
  }
  const sims = Math.max(50, Math.min(2000, Math.round(nSimulations)));
  const actual = pathMetrics(tradePnls, initialCapital, barsPerYear);
  if (!actual) {
    return { ok: false, error: 'Monte Carlo requires positive finite equity at every observed trade step.' };
  }

  const rng = mulberry32(seed);
  const simSharpes: number[] = [];
  let sharpeGe = 0;
  let ddGe = 0;

  // Downsample curve points to <= 80 for compact fan chart JSON
  const n = tradePnls.length;
  const maxPts = Math.min(n, 80);
  const stepIdxSet = new Set<number>();
  for (let k = 0; k < maxPts; k++) {
    stepIdxSet.add(Math.min(n - 1, Math.round((k * (n - 1)) / Math.max(1, maxPts - 1))));
  }
  const stepIndices = Array.from(stepIdxSet).sort((a, b) => a - b);
  const bandBuckets: number[][] = stepIndices.map(() => []);

  const scratch = tradePnls.slice();
  for (let s = 0; s < sims; s++) {
    // Fisher-Yates shuffle
    for (let i = scratch.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = scratch[i];
      scratch[i] = scratch[j];
      scratch[j] = tmp;
    }
    const m = pathMetrics(scratch, initialCapital, barsPerYear);
    if (!m) {
      return { ok: false, error: `Simulated path ${s + 1} hit non-positive equity.` };
    }
    simSharpes.push(m.sharpe);
    if (m.sharpe >= actual.sharpe) sharpeGe++;
    if (m.maxDd >= actual.maxDd) ddGe++; // less negative = better
    for (let k = 0; k < stepIndices.length; k++) {
      bandBuckets[k].push(m.equity[stepIndices[k] + 1]);
    }
  }

  const sortedSharpes = simSharpes.slice().sort((a, b) => a - b);
  const actualSub = stepIndices.map((idx) => Number(actual.equity[idx + 1].toFixed(2)));
  const p5: number[] = [];
  const p25: number[] = [];
  const p50: number[] = [];
  const p75: number[] = [];
  const p95: number[] = [];
  for (const b of bandBuckets) {
    b.sort((a, c) => a - c);
    p5.push(Number(percentile(b, 5).toFixed(2)));
    p25.push(Number(percentile(b, 25).toFixed(2)));
    p50.push(Number(percentile(b, 50).toFixed(2)));
    p75.push(Number(percentile(b, 75).toFixed(2)));
    p95.push(Number(percentile(b, 95).toFixed(2)));
  }

  return {
    ok: true,
    actualSharpe: Number(actual.sharpe.toFixed(4)),
    actualMaxDdPct: Number((actual.maxDd * 100).toFixed(4)),
    pValueSharpe: Number((sharpeGe / sims).toFixed(4)),
    pValueMaxDd: Number((ddGe / sims).toFixed(4)),
    simulatedSharpeMean: Number(mean(simSharpes).toFixed(4)),
    simulatedSharpeStd: Number(stdPop(simSharpes).toFixed(4)),
    simulatedSharpeP5: Number(percentile(sortedSharpes, 5).toFixed(4)),
    simulatedSharpeP95: Number(percentile(sortedSharpes, 95).toFixed(4)),
    nSimulations: sims,
    nTrades: n,
    equityBands: {
      steps: stepIndices.map((idx) => idx + 1),
      initialCapital: Number(initialCapital.toFixed(2)),
      actual: actualSub,
      p5,
      p25,
      p50,
      p75,
      p95,
    },
  };
}

export function bootstrapSharpeCi(
  equityValues: number[],
  initialCapital: number,
  nBootstrap = 500,
  confidence = 0.95,
  barsPerYear = 365,
  seed = 42
): BootstrapReport | ValidationError {
  if (equityValues.length < 5) {
    return { ok: false, error: 'Need at least 5 equity observations for bootstrap Sharpe CI.' };
  }
  const returns: number[] = [];
  let prev = initialCapital > 0 ? initialCapital : equityValues[0];
  for (let i = 0; i < equityValues.length; i++) {
    const v = equityValues[i];
    if (!Number.isFinite(v) || v <= 0) {
      return { ok: false, error: 'Bootstrap Sharpe CI requires positive finite observed equity.' };
    }
    if (i === 0 && initialCapital <= 0) {
      prev = v;
      continue;
    }
    returns.push((v - prev) / prev);
    prev = v;
  }
  if (returns.length < 5) {
    return { ok: false, error: 'Need at least 5 return observations.' };
  }

  const obsSharpe = sharpeOfReturns(returns, barsPerYear);
  const sims = Math.max(50, Math.min(2000, Math.round(nBootstrap)));
  const rng = mulberry32(seed);
  const boot: number[] = [];
  const sample = new Array<number>(returns.length);
  for (let b = 0; b < sims; b++) {
    for (let i = 0; i < returns.length; i++) {
      sample[i] = returns[Math.floor(rng() * returns.length)];
    }
    boot.push(sharpeOfReturns(sample, barsPerYear));
  }
  boot.sort((a, b) => a - b);
  const alpha = (1 - confidence) / 2;
  const posCount = boot.filter((s) => s > 0).length;

  return {
    ok: true,
    observedSharpe: Number(obsSharpe.toFixed(4)),
    ciLower: Number(percentile(boot, alpha * 100).toFixed(4)),
    ciUpper: Number(percentile(boot, (1 - alpha) * 100).toFixed(4)),
    medianSharpe: Number(percentile(boot, 50).toFixed(4)),
    probPositive: Number((posCount / sims).toFixed(4)),
    confidence,
    nBootstrap: sims,
    nObservations: returns.length,
  };
}

export function walkForwardAnalysis(
  equityCurve: Array<{ time: number; equityUsd: number }>,
  trades: Array<{ entryTime: number; netPnlUsd: number }>,
  initialCapital: number,
  nWindows = 5,
  barsPerYear = 365
): WalkForwardReport | ValidationError {
  const nw = Math.max(2, Math.min(12, Math.round(nWindows)));
  if (equityCurve.length < nw * 2) {
    return { ok: false, error: `Need at least ${nw * 2} bars for ${nw} walk-forward windows.` };
  }
  const winSize = Math.floor(equityCurve.length / nw);
  const windows: WalkForwardWindow[] = [];

  for (let i = 0; i < nw; i++) {
    const startIdx = i * winSize;
    const endIdx = i < nw - 1 ? (i + 1) * winSize : equityCurve.length;
    const slice = equityCurve.slice(startIdx, endIdx);
    const anchor = startIdx === 0 ? initialCapital : equityCurve[startIdx - 1].equityUsd;
    const measured = [anchor, ...slice.map((p) => p.equityUsd)];
    if (measured.some((v) => !Number.isFinite(v) || v <= 0)) {
      return { ok: false, error: `Window ${i + 1} encountered non-positive equity.` };
    }
    const ret = measured[measured.length - 1] / measured[0] - 1;
    const rets: number[] = [];
    let peak = measured[0];
    let minDd = 0;
    for (let k = 1; k < measured.length; k++) {
      rets.push((measured[k] - measured[k - 1]) / measured[k - 1]);
      if (measured[k] > peak) peak = measured[k];
      const dd = (measured[k] - peak) / peak;
      if (dd < minDd) minDd = dd;
    }
    const winStart = slice[0].time;
    const winEnd = slice[slice.length - 1].time;
    const winTrades = trades.filter((t) => t.entryTime >= winStart && t.entryTime <= winEnd);
    const winWins = winTrades.filter((t) => t.netPnlUsd > 0).length;

    windows.push({
      window: i + 1,
      startTime: winStart,
      endTime: winEnd,
      returnPct: Number((ret * 100).toFixed(4)),
      sharpe: Number(sharpeOfReturns(rets, barsPerYear).toFixed(4)),
      maxDdPct: Number((minDd * 100).toFixed(4)),
      trades: winTrades.length,
      winRatePct: winTrades.length > 0 ? Number(((winWins / winTrades.length) * 100).toFixed(2)) : 0,
    });
  }

  const retList = windows.map((w) => w.returnPct);
  const shList = windows.map((w) => w.sharpe);
  const profitableWindows = windows.filter((w) => w.returnPct > 0).length;

  return {
    ok: true,
    analysisType: 'window_consistency',
    nWindows: nw,
    windows,
    profitableWindows,
    consistencyRatePct: Number(((profitableWindows / nw) * 100).toFixed(2)),
    returnMeanPct: Number(mean(retList).toFixed(4)),
    returnStdPct: Number(stdPop(retList).toFixed(4)),
    sharpeMean: Number(mean(shList).toFixed(4)),
    sharpeStd: Number(stdPop(shList).toFixed(4)),
  };
}

export function validateBacktestResult(
  result: BacktestResult,
  options?: { nSimulations?: number; nBootstrap?: number; nWindows?: number; seed?: number }
): FullValidationReport {
  const bpy = barsPerYearForInterval(result.interval);
  const initCap = result.metrics.startingBalanceUsd;
  const seed = options?.seed ?? 42;
  // Realised trade outcomes are resampled in exit-time order for block bootstrap.
  const chronologicalTrades = [...result.trades].sort(
    (a, b) => a.exitTime - b.exitTime || a.entryTime - b.entryTime
  );
  const observedTradePnls = chronologicalTrades.map((trade) => trade.netPnlUsd);
  const bootstrapRisk = (() => {
    try {
      return runMonteCarloRisk({
        tradePnlsUsd: observedTradePnls,
        startingEquity: initCap,
        simulations: options?.nSimulations ?? 2_000,
        tradesPerSimulation: result.trades.length,
        drawdownThresholdPct: 0.2,
        seed,
      });
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : 'Bootstrap drawdown analysis failed.' };
    }
  })();
  const blockBootstrapRisk = (() => {
    try {
      return runMonteCarloRisk({
        tradePnlsUsd: observedTradePnls,
        startingEquity: initCap,
        simulations: options?.nSimulations ?? 2_000,
        tradesPerSimulation: observedTradePnls.length,
        drawdownThresholdPct: 0.2,
        resamplingMethod: 'moving-block',
        seed,
      });
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : 'Moving-block drawdown analysis failed.' };
    }
  })();
  return {
    sourceParity: 'vendor/vibe-trading/agent/backtest/validation.py',
    barsPerYear: bpy,
    generatedAt: new Date().toISOString(),
    monteCarlo: monteCarloTest(
      result.trades.map((t) => t.netPnlUsd),
      initCap,
      options?.nSimulations ?? 500,
      seed,
      bpy
    ),
    bootstrapRisk,
    blockBootstrapRisk,
    bootstrapSharpe: bootstrapSharpeCi(
      result.equityCurve.map((p) => p.equityUsd),
      initCap,
      options?.nBootstrap ?? 500,
      0.95,
      bpy,
      seed
    ),
    walkForward: walkForwardAnalysis(
      result.equityCurve,
      result.trades,
      initCap,
      options?.nWindows ?? 5,
      bpy
    ),
  };
}

// ---------------------------------------------------------------------------
// Upstream regime.py parity: Correlation Edge Density + Hysteresis State Machine
// ---------------------------------------------------------------------------
export interface RegimePoint {
  time: number;
  density: number | null;
  smoothed: number | null;
  fused: boolean;
}

export interface RegimeReport {
  sourceParity: 'vendor/vibe-trading/agent/backtest/regime.py';
  symbols: string[];
  interval: MarketInterval;
  corrWindow: number;
  edgeThreshold: number;
  enterThreshold: number;
  exitThreshold: number;
  currentState: 'FUSED' | 'DECOUPLED' | 'INSUFFICIENT_DATA';
  latestDensity: number | null;
  latestSmoothed: number | null;
  fusedBarPct: number;
  pairCorrelations: Array<{ pair: string; correlation: number }>;
  timeline: RegimePoint[];
}

function pearson(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 3) return null;
  const mx = mean(x);
  const my = mean(y);
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  if (den <= 1e-12) return null;
  return num / den;
}

export function computeRegimeTimeline(
  seriesBySymbol: Record<string, OhlcvCandle[]>,
  interval: MarketInterval,
  opts?: { corrWindow?: number; smoothWindow?: number; edgeThreshold?: number; enterThreshold?: number; exitThreshold?: number }
): RegimeReport {
  const symbols = Object.keys(seriesBySymbol);
  const corrWindow = Math.max(8, Math.min(60, opts?.corrWindow ?? 20));
  const smoothWindow = Math.max(2, Math.min(15, opts?.smoothWindow ?? 5));
  const edgeThreshold = opts?.edgeThreshold ?? 0.5;
  const enterThreshold = opts?.enterThreshold ?? 0.65;
  const exitThreshold = opts?.exitThreshold ?? 0.45;

  // Inner-join close prices by candle openTime
  const maps = symbols.map((sym) => {
    const m = new Map<number, number>();
    for (const c of seriesBySymbol[sym]) {
      if (c.closed && c.close > 0) m.set(c.openTime, c.close);
    }
    return m;
  });
  const commonTimes =
    maps.length > 0
      ? Array.from(maps[0].keys())
          .filter((t) => maps.every((m) => m.has(t)))
          .sort((a, b) => a - b)
      : [];

  const returnsBySym: number[][] = symbols.map(() => []);
  const retTimes: number[] = [];
  for (let i = 1; i < commonTimes.length; i++) {
    const tPrev = commonTimes[i - 1];
    const tCur = commonTimes[i];
    retTimes.push(tCur);
    for (let s = 0; s < symbols.length; s++) {
      const p0 = maps[s].get(tPrev)!;
      const p1 = maps[s].get(tCur)!;
      returnsBySym[s].push((p1 - p0) / p0);
    }
  }

  const nPairs = (symbols.length * (symbols.length - 1)) / 2;
  const rawDensity: Array<number | null> = [];
  const latestPairCorrs: Array<{ pair: string; correlation: number }> = [];

  for (let i = 0; i < retTimes.length; i++) {
    if (nPairs === 0 || i + 1 < corrWindow) {
      rawDensity.push(null);
      continue;
    }
    let edges = 0;
    let valid = true;
    const curPairs: Array<{ pair: string; correlation: number }> = [];
    for (let a = 0; a < symbols.length; a++) {
      for (let b = a + 1; b < symbols.length; b++) {
        const ra = returnsBySym[a].slice(i + 1 - corrWindow, i + 1);
        const rb = returnsBySym[b].slice(i + 1 - corrWindow, i + 1);
        const r = pearson(ra, rb);
        if (r === null) {
          valid = false;
        } else {
          if (Math.abs(r) >= edgeThreshold) edges++;
          if (i === retTimes.length - 1) {
            curPairs.push({ pair: `${symbols[a]} / ${symbols[b]}`, correlation: Number(r.toFixed(4)) });
          }
        }
      }
    }
    rawDensity.push(valid ? edges / nPairs : null);
    if (i === retTimes.length - 1) latestPairCorrs.push(...curPairs);
  }

  // Causal trailing smoothing + Schmitt-trigger hysteresis
  let fused = false;
  const timeline: RegimePoint[] = [];
  let fusedCount = 0;
  let validCount = 0;

  for (let i = 0; i < retTimes.length; i++) {
    const d = rawDensity[i];
    let sm: number | null = null;
    if (d !== null) {
      const win: number[] = [];
      for (let k = Math.max(0, i + 1 - smoothWindow); k <= i; k++) {
        if (rawDensity[k] !== null) win.push(rawDensity[k]!);
      }
      sm = win.length > 0 ? mean(win) : null;
    }
    if (sm !== null) {
      validCount++;
      if (!fused && sm >= enterThreshold) fused = true;
      else if (fused && sm <= exitThreshold) fused = false;
      if (fused) fusedCount++;
    }
    timeline.push({
      time: retTimes[i],
      density: d !== null ? Number(d.toFixed(4)) : null,
      smoothed: sm !== null ? Number(sm.toFixed(4)) : null,
      fused,
    });
  }

  const lastValid = [...timeline].reverse().find((p) => p.smoothed !== null) ?? null;
  return {
    sourceParity: 'vendor/vibe-trading/agent/backtest/regime.py',
    symbols,
    interval,
    corrWindow,
    edgeThreshold,
    enterThreshold,
    exitThreshold,
    currentState: !lastValid ? 'INSUFFICIENT_DATA' : lastValid.fused ? 'FUSED' : 'DECOUPLED',
    latestDensity: lastValid?.density ?? null,
    latestSmoothed: lastValid?.smoothed ?? null,
    fusedBarPct: validCount > 0 ? Number(((fusedCount / validCount) * 100).toFixed(2)) : 0,
    pairCorrelations: latestPairCorrs,
    timeline: timeline.slice(-120),
  };
}

// ---------------------------------------------------------------------------
// Upstream optimizers/ parity: Equal-Vol, Risk-Parity, Min-Variance
// ---------------------------------------------------------------------------
export type OptimizerMethod = 'equal_volatility' | 'risk_parity' | 'min_variance';

export interface PortfolioOptimizationReport {
  sourceParity: 'vendor/vibe-trading/agent/backtest/optimizers/';
  method: OptimizerMethod;
  interval: MarketInterval;
  observations: number;
  assets: Array<{
    symbol: string;
    weightPct: number;
    annualizedVolPct: number;
    annualizedReturnPct: number;
    riskContributionPct: number;
  }>;
  portfolioAnnualizedVolPct: number;
  portfolioAnnualizedReturnPct: number;
  portfolioSharpe: number;
}

export function optimizePortfolio(
  seriesBySymbol: Record<string, OhlcvCandle[]>,
  interval: MarketInterval,
  method: OptimizerMethod = 'risk_parity'
): PortfolioOptimizationReport {
  const symbols = Object.keys(seriesBySymbol);
  const n = symbols.length;
  if (n === 0) throw new Error('At least one symbol is required for portfolio optimization.');

  const bpy = barsPerYearForInterval(interval);
  const maps = symbols.map((sym) => {
    const m = new Map<number, number>();
    for (const c of seriesBySymbol[sym]) {
      if (c.closed && c.close > 0) m.set(c.openTime, c.close);
    }
    return m;
  });
  const commonTimes = Array.from(maps[0].keys())
    .filter((t) => maps.every((m) => m.has(t)))
    .sort((a, b) => a - b);

  if (commonTimes.length < 15) {
    throw new Error('Insufficient overlapping closed bars for portfolio optimization.');
  }

  const rets: number[][] = symbols.map(() => []);
  for (let i = 1; i < commonTimes.length; i++) {
    for (let s = 0; s < n; s++) {
      const p0 = maps[s].get(commonTimes[i - 1])!;
      const p1 = maps[s].get(commonTimes[i])!;
      rets[s].push((p1 - p0) / p0);
    }
  }
  const T = rets[0].length;
  const mu = rets.map((r) => mean(r));
  const cov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let t = 0; t < T; t++) s += (rets[i][t] - mu[i]) * (rets[j][t] - mu[j]);
      cov[i][j] = s / Math.max(1, T - 1);
    }
    cov[i][i] += 1e-10; // slight ridge for numerical stability
  }
  const vols = cov.map((row, i) => Math.sqrt(Math.max(1e-12, row[i])));

  const normalize = (w: number[]) => {
    const clipped = w.map((v) => Math.max(0, Number.isFinite(v) ? v : 0));
    const total = clipped.reduce((a, b) => a + b, 0);
    return total > 0 ? clipped.map((v) => v / total) : clipped.map(() => 1 / n);
  };

  let w: number[];
  if (method === 'equal_volatility') {
    w = normalize(vols.map((v) => 1 / v));
  } else if (method === 'risk_parity') {
    // Iterative multiplicative risk-contribution balancing (long-only ERC)
    w = normalize(vols.map((v) => 1 / v));
    for (let iter = 0; iter < 150; iter++) {
      const mrc = new Array<number>(n).fill(0);
      let portVar = 0;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < n; j++) s += cov[i][j] * w[j];
        mrc[i] = s;
        portVar += w[i] * s;
      }
      if (portVar <= 1e-15) break;
      const target = portVar / n;
      for (let i = 0; i < n; i++) {
        const rc = w[i] * mrc[i];
        if (rc > 1e-15) w[i] *= Math.sqrt(target / rc);
      }
      w = normalize(w);
    }
  } else {
    // Minimum variance via projected gradient descent onto the simplex
    w = normalize(vols.map((v) => 1 / v));
    const trace = cov.reduce((acc, r, i) => acc + r[i], 0);
    const lr = trace > 0 ? 0.5 / trace : 1;
    for (let iter = 0; iter < 400; iter++) {
      const grad = new Array<number>(n).fill(0);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < n; j++) s += cov[i][j] * w[j];
        grad[i] = 2 * s;
      }
      const next = w.map((wi, i) => wi - lr * grad[i]);
      w = normalize(next);
    }
  }

  let portVar = 0;
  const rcRaw = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += cov[i][j] * w[j];
    rcRaw[i] = w[i] * s;
    portVar += rcRaw[i];
  }
  const portMean = w.reduce((acc, wi, i) => acc + wi * mu[i], 0);
  const portVol = Math.sqrt(Math.max(0, portVar));

  return {
    sourceParity: 'vendor/vibe-trading/agent/backtest/optimizers/',
    method,
    interval,
    observations: T,
    assets: symbols.map((symbol, i) => ({
      symbol,
      weightPct: Number((w[i] * 100).toFixed(2)),
      annualizedVolPct: Number((vols[i] * Math.sqrt(bpy) * 100).toFixed(2)),
      annualizedReturnPct: Number((mu[i] * bpy * 100).toFixed(2)),
      riskContributionPct: portVar > 0 ? Number(((rcRaw[i] / portVar) * 100).toFixed(2)) : Number((100 / n).toFixed(2)),
    })),
    portfolioAnnualizedVolPct: Number((portVol * Math.sqrt(bpy) * 100).toFixed(2)),
    portfolioAnnualizedReturnPct: Number((portMean * bpy * 100).toFixed(2)),
    portfolioSharpe: portVol > 1e-12 ? Number(((portMean / portVol) * Math.sqrt(bpy)).toFixed(3)) : 0,
  };
}

// ---------------------------------------------------------------------------
// Verbatim Upstream Alpha Zoo Formula Implementations (Single-Asset Time-Series)
// ---------------------------------------------------------------------------
export interface ComputableAlphaSpec {
  id: string;
  zoo: 'alpha101' | 'gtja191' | 'qlib158' | 'academic';
  nickname: string;
  theme: string;
  formula: string;
  relativePath: string;
  minWarmupBars: number;
  singleAssetNote: string;
}

export const COMPUTABLE_ALPHAS: ComputableAlphaSpec[] = [
  {
    id: 'alpha101_006',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #6',
    theme: 'volume / reversal',
    formula: '-1 * ts_corr(open, volume, 10)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_006.py',
    minWarmupBars: 12,
    singleAssetNote: 'Exact formula from upstream (no cross-sectional rank required).',
  },
  {
    id: 'alpha101_012',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #12',
    theme: 'volume / reversal',
    formula: 'sign(delta(volume, 1)) * (-1 * delta(close, 1))',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_012.py',
    minWarmupBars: 4,
    singleAssetNote: 'Exact formula from upstream (no cross-sectional rank required).',
  },
  {
    id: 'alpha101_024',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #24',
    theme: 'momentum',
    formula: 'if delta(sma100,100)/delay(close,100) <= 0.05: -(close - ts_min(close,100)) else -delta(close,3)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_024.py',
    minWarmupBars: 205,
    singleAssetNote: 'Exact piecewise formula from upstream (requires >= 205 bars).',
  },
  {
    id: 'alpha101_054',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #54',
    theme: 'reversal',
    formula: '-1 * ((low - close) * open^5) / ((low - high) * close^5)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_054.py',
    minWarmupBars: 4,
    singleAssetNote: 'Exact ratio computed via (open/close)^5 to avoid float overflow.',
  },
  {
    id: 'alpha101_101',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #101',
    theme: 'reversal / candle body',
    formula: '(close - open) / ((high - low) + 0.001)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_101.py',
    minWarmupBars: 2,
    singleAssetNote: 'Exact formula from upstream (candle body-to-range ratio).',
  },
  {
    id: 'alpha101_001',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #1 (TS form)',
    theme: 'reversal / volatility',
    formula: 'ts_argmax(SignedPower((returns<0)?stddev(returns,20):close, 2), 5)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_001.py',
    minWarmupBars: 26,
    singleAssetNote: 'Single-asset time-series form (upstream applies cross-sectional rank across equity universe).',
  },
  {
    id: 'academic_high52w',
    zoo: 'academic',
    nickname: 'George-Hwang 2004 High Momentum',
    theme: 'momentum',
    formula: 'close / ts_max(close, 252)',
    relativePath: 'agent/src/factors/zoo/academic/high52w.py',
    minWarmupBars: 252,
    singleAssetNote: 'Single-asset ratio with rolling time-series z-score (upstream uses cross-sectional z-score).',
  },
  {
    id: 'academic_strev',
    zoo: 'academic',
    nickname: 'Jegadeesh 1990 Short-Term Reversal',
    theme: 'reversal',
    formula: '-((close_t - close_{t-21}) / close_{t-21})',
    relativePath: 'agent/src/factors/zoo/academic/strev.py',
    minWarmupBars: 23,
    singleAssetNote: 'Single-asset inverse 21-bar return with rolling z-score.',
  },
  {
    id: 'academic_retskew',
    zoo: 'academic',
    nickname: 'Harvey-Siddique 2000 Return Skewness',
    theme: 'volatility',
    formula: '-skew_60(r_t)',
    relativePath: 'agent/src/factors/zoo/academic/retskew.py',
    minWarmupBars: 62,
    singleAssetNote: 'Single-asset negative 60-bar sample skewness of simple returns.',
  },
  {
    id: 'academic_illiq',
    zoo: 'academic',
    nickname: 'Amihud 2002 Illiquidity',
    theme: 'liquidity',
    formula: 'ts_mean(|r_t| / (close_t * volume_t), 21)',
    relativePath: 'agent/src/factors/zoo/academic/illiq.py',
    minWarmupBars: 23,
    singleAssetNote: 'Single-asset 21-bar Amihud price-impact ratio.',
  },
  ...EXTRA_COMPUTABLE_ALPHAS,
  ...EXTRA_COMPUTABLE_ALPHAS_2,
];

export function computeAlphaSeries(alphaId: string, candles: OhlcvCandle[]): Array<number | null> {
  const n = candles.length;
  const open = candles.map((c) => c.open);
  const high = candles.map((c) => c.high);
  const low = candles.map((c) => c.low);
  const close = candles.map((c) => c.close);
  const volume = candles.map((c) => c.volume);
  const ret = close.map((c, i) => (i > 0 && close[i - 1] > 0 ? (c - close[i - 1]) / close[i - 1] : null));
  const out: Array<number | null> = new Array<number | null>(n).fill(null);

  switch (alphaId) {
    case 'alpha101_006':
      for (let i = 9; i < n; i++) {
        const r = pearson(open.slice(i - 9, i + 1), volume.slice(i - 9, i + 1));
        out[i] = r === null ? null : -r;
      }
      return out;
    case 'alpha101_012':
      for (let i = 1; i < n; i++) {
        const dv = volume[i] - volume[i - 1];
        const sgn = dv > 0 ? 1 : dv < 0 ? -1 : 0;
        out[i] = sgn * -(close[i] - close[i - 1]);
      }
      return out;
    case 'alpha101_024': {
      const m100: Array<number | null> = new Array<number | null>(n).fill(null);
      for (let i = 99; i < n; i++) m100[i] = mean(close.slice(i - 99, i + 1));
      for (let i = 199; i < n; i++) {
        const a = m100[i];
        const b = m100[i - 100];
        const d100 = close[i - 100];
        if (a === null || b === null || d100 <= 0) continue;
        const x = (a - b) / d100;
        if (x <= 0.05) {
          let mn = close[i];
          for (let k = i - 99; k <= i; k++) if (close[k] < mn) mn = close[k];
          out[i] = -(close[i] - mn);
        } else {
          out[i] = -(close[i] - close[i - 3]);
        }
      }
      return out;
    }
    case 'alpha101_054':
      for (let i = 0; i < n; i++) {
        const denom = low[i] - high[i];
        if (Math.abs(denom) <= 1e-12 || close[i] <= 0) continue;
        const ratio = Math.pow(open[i] / close[i], 5);
        out[i] = -((low[i] - close[i]) / denom) * ratio;
      }
      return out;
    case 'alpha101_101':
      for (let i = 0; i < n; i++) {
        out[i] = (close[i] - open[i]) / (high[i] - low[i] + 0.001);
      }
      return out;
    case 'alpha101_001': {
      const x: Array<number | null> = new Array<number | null>(n).fill(null);
      for (let i = 20; i < n; i++) {
        const r = ret[i];
        if (r === null) continue;
        if (r < 0) {
          const win = ret.slice(i - 19, i + 1).filter((v): v is number => v !== null);
          const sd = stdPop(win);
          x[i] = sd * sd;
        } else {
          x[i] = close[i] * close[i];
        }
      }
      for (let i = 24; i < n; i++) {
        let bestIdx = -1;
        let bestVal = -Infinity;
        let valid = true;
        for (let k = 0; k < 5; k++) {
          const v = x[i - 4 + k];
          if (v === null) {
            valid = false;
            break;
          }
          if (v >= bestVal) {
            bestVal = v;
            bestIdx = k;
          }
        }
        if (valid) out[i] = bestIdx / 4 - 0.5;
      }
      return out;
    }
    case 'academic_high52w':
      for (let i = 251; i < n; i++) {
        let mx = close[i];
        for (let k = i - 251; k <= i; k++) if (close[k] > mx) mx = close[k];
        if (mx > 0) out[i] = close[i] / mx;
      }
      return out;
    case 'academic_strev':
      for (let i = 21; i < n; i++) {
        if (close[i - 21] > 0) out[i] = -((close[i] - close[i - 21]) / close[i - 21]);
      }
      return out;
    case 'academic_retskew':
      for (let i = 60; i < n; i++) {
        const win = ret.slice(i - 59, i + 1).filter((v): v is number => v !== null);
        if (win.length < 60) continue;
        const m = mean(win);
        const s = stdPop(win);
        if (s <= 1e-12) continue;
        let m3 = 0;
        for (const v of win) m3 += Math.pow((v - m) / s, 3);
        out[i] = -(m3 / win.length);
      }
      return out;
    case 'academic_illiq': {
      const daily: Array<number | null> = new Array<number | null>(n).fill(null);
      for (let i = 1; i < n; i++) {
        const dv = close[i] * volume[i];
        if (ret[i] !== null && dv > 0) daily[i] = Math.abs(ret[i]!) / dv;
      }
      for (let i = 21; i < n; i++) {
        const win = daily.slice(i - 20, i + 1).filter((v): v is number => v !== null);
        if (win.length === 21) out[i] = mean(win);
      }
      return out;
    }
    default: {
      const extra = computeExtraAlphaSeries(alphaId, candles);
      if (extra !== null) return extra;
      const extra2 = computeExtraAlphaSeries2(alphaId, candles);
      if (extra2 !== null) return extra2;
      throw new Error(`Alpha '${alphaId}' does not have a local pure-TS formula implementation yet.`);
    }
  }
}

function spearmanRankCorr(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 10) return null;
  const rank = (arr: number[]) => {
    const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const r = new Array<number>(arr.length);
    for (let i = 0; i < indexed.length; i++) r[indexed[i].i] = i + 1;
    return r;
  };
  return pearson(rank(x), rank(y));
}

export interface AlphaEvaluationReport {
  spec: ComputableAlphaSpec;
  symbol: string;
  interval: MarketInterval;
  forwardBars: number;
  barsUsed: number;
  validObservations: number;
  latestRaw: number | null;
  latestZScore: number | null;
  signalDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  spearmanIc: number | null;
  icir: number | null;
  hitRatePct: number | null;
  topQuantileAvgFwdPct: number | null;
  bottomQuantileAvgFwdPct: number | null;
  series: Array<{ time: number; zScore: number; close: number }>;
}

export function evaluateAlphaOnCandles(
  alphaId: string,
  symbol: string,
  interval: MarketInterval,
  candles: OhlcvCandle[],
  forwardBars = 5
): AlphaEvaluationReport {
  const spec = COMPUTABLE_ALPHAS.find((a) => a.id === alphaId);
  if (!spec) {
    throw new Error(`Unknown computable alpha: ${alphaId}`);
  }
  const closed = candles.filter((c) => c.closed);
  const raw = computeAlphaSeries(alphaId, closed);
  const fwd = Math.max(1, Math.min(24, Math.round(forwardBars)));

  // Rolling causal z-score (window 40 bars) so no look-ahead leaks into signals
  const zWindow = 40;
  const zScores: Array<number | null> = new Array<number | null>(closed.length).fill(null);
  for (let i = 0; i < closed.length; i++) {
    if (raw[i] === null) continue;
    const hist: number[] = [];
    for (let k = Math.max(0, i + 1 - zWindow); k <= i; k++) {
      if (raw[k] !== null) hist.push(raw[k]!);
    }
    if (hist.length < 10) continue;
    const sd = stdPop(hist);
    zScores[i] = sd > 1e-12 ? (raw[i]! - mean(hist)) / sd : 0;
  }

  const pairs: Array<{ z: number; fwdRet: number }> = [];
  for (let i = 0; i + fwd < closed.length; i++) {
    const z = zScores[i];
    if (z === null || !Number.isFinite(z)) continue;
    const p0 = closed[i].close;
    const p1 = closed[i + fwd].close;
    if (p0 > 0) pairs.push({ z, fwdRet: (p1 - p0) / p0 });
  }

  const ic = spearmanRankCorr(
    pairs.map((p) => p.z),
    pairs.map((p) => p.fwdRet)
  );

  // Rolling block IC for ICIR estimate
  const blockSize = Math.max(15, Math.floor(pairs.length / 5));
  const blockIcs: number[] = [];
  for (let i = 0; i + blockSize <= pairs.length; i += blockSize) {
    const slice = pairs.slice(i, i + blockSize);
    const bic = spearmanRankCorr(
      slice.map((p) => p.z),
      slice.map((p) => p.fwdRet)
    );
    if (bic !== null) blockIcs.push(bic);
  }
  const icStd = stdPop(blockIcs);
  const icir = blockIcs.length >= 2 && icStd > 1e-6 ? mean(blockIcs) / icStd : null;

  const hits = pairs.filter((p) => (p.z > 0 && p.fwdRet > 0) || (p.z < 0 && p.fwdRet < 0)).length;
  const sortedByZ = pairs.slice().sort((a, b) => a.z - b.z);
  const qSize = Math.max(3, Math.floor(sortedByZ.length / 4));
  const botQ = sortedByZ.slice(0, qSize).map((p) => p.fwdRet);
  const topQ = sortedByZ.slice(-qSize).map((p) => p.fwdRet);

  const lastIdx = closed.length - 1;
  const latestZ = lastIdx >= 0 ? zScores[lastIdx] : null;
  const latestRaw = lastIdx >= 0 ? raw[lastIdx] : null;
  const direction: AlphaEvaluationReport['signalDirection'] =
    latestZ === null ? 'NEUTRAL' : latestZ >= 1.0 ? 'BULLISH' : latestZ <= -1.0 ? 'BEARISH' : 'NEUTRAL';

  const series: Array<{ time: number; zScore: number; close: number }> = [];
  for (let i = 0; i < closed.length; i++) {
    if (zScores[i] !== null) {
      series.push({
        time: closed[i].openTime,
        zScore: Number(zScores[i]!.toFixed(4)),
        close: closed[i].close,
      });
    }
  }

  return {
    spec,
    symbol,
    interval,
    forwardBars: fwd,
    barsUsed: closed.length,
    validObservations: pairs.length,
    latestRaw: latestRaw !== null && Number.isFinite(latestRaw) ? Number(latestRaw.toFixed(6)) : null,
    latestZScore: latestZ !== null && Number.isFinite(latestZ) ? Number(latestZ.toFixed(4)) : null,
    signalDirection: direction,
    spearmanIc: ic !== null ? Number(ic.toFixed(4)) : null,
    icir: icir !== null ? Number(icir.toFixed(4)) : null,
    hitRatePct: pairs.length > 0 ? Number(((hits / pairs.length) * 100).toFixed(2)) : null,
    topQuantileAvgFwdPct: topQ.length > 0 ? Number((mean(topQ) * 100).toFixed(4)) : null,
    bottomQuantileAvgFwdPct: botQ.length > 0 ? Number((mean(botQ) * 100).toFixed(4)) : null,
    series: series.slice(-120),
  };
}
