import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import {
  benjaminiHochbergAdjust,
  DEFAULT_DISCOVERY_COSTS,
  type DiscoveryCostConfig,
  type ValidationStatus,
} from './vibeDiscovery.ts';
import {
  DEFAULT_DEEP_TARGETS,
  DISCOVERY_SYMBOLS,
  loadHistoricalDataset,
  type HistoricalDatasetMeta,
} from './vibeHistory.ts';
import {
  computePhase4SplitBounds,
  freezeHoldoutWindow,
  loadHoldoutRegistry,
  recordHoldoutEvaluation,
  type HoldoutRegistryState,
} from './vibeHoldout.ts';
import {
  barsPerYearForInterval,
  bootstrapSharpeCi,
  COMPUTABLE_ALPHAS,
  computeAlphaSeries,
  type ComputableAlphaSpec,
} from './vibeQuant.ts';

// ---------------------------------------------------------------------------
// 7-Way Causal Market Regime Classification
// ---------------------------------------------------------------------------
export type TrendRegime =
  | 'STRONG_UPTREND'
  | 'WEAK_UPTREND'
  | 'SIDEWAYS'
  | 'WEAK_DOWNTREND'
  | 'STRONG_DOWNTREND';

export type VolRegime = 'HIGH_VOL' | 'LOW_VOL';

export type Phase4RegimeTag = TrendRegime | VolRegime;

export const ALL_TREND_REGIMES: TrendRegime[] = [
  'STRONG_UPTREND',
  'WEAK_UPTREND',
  'SIDEWAYS',
  'WEAK_DOWNTREND',
  'STRONG_DOWNTREND',
];
export const ALL_VOL_REGIMES: VolRegime[] = ['HIGH_VOL', 'LOW_VOL'];

export interface BarRegime {
  trend: TrendRegime;
  vol: VolRegime;
}

/**
 * Strictly causal 7-regime classification using lagged bars [t - win .. t].
 * Trend: rolling cumulative return normalized by realized volatility (t-stat style).
 * Volatility: rolling bar-return std vs expanding causal median std.
 */
export function classifyRegimesCausal(candles: OhlcvCandle[], trendWindow = 24, volWindow = 24): BarRegime[] {
  const n = candles.length;
  const rets: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const prev = candles[i - 1].close;
    rets[i] = prev > 0 ? (candles[i].close - prev) / prev : 0;
  }

  const volSeries: number[] = new Array(n).fill(0);
  for (let i = volWindow; i < n; i++) {
    let s = 0;
    for (let j = i - volWindow + 1; j <= i; j++) s += rets[j];
    const m = s / volWindow;
    let vv = 0;
    for (let j = i - volWindow + 1; j <= i; j++) vv += (rets[j] - m) * (rets[j] - m);
    volSeries[i] = Math.sqrt(vv / volWindow);
  }

  const out: BarRegime[] = new Array(n);
  // Expanding sorted median approximation using periodic sampling
  const histVols: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i >= volWindow && Number.isFinite(volSeries[i])) histVols.push(volSeries[i]);
    const sample = histVols.length > 0 ? histVols : [0];
    // Compute causal median over rolling lookback up to 720 bars to stay fast & causal
    const slice = sample.length > 720 ? sample.slice(-720) : sample;
    const sorted = slice.slice().sort((a, b) => a - b);
    const medVol = sorted[Math.floor(sorted.length / 2)] || 0;
    const vol: VolRegime = volSeries[i] >= medVol ? 'HIGH_VOL' : 'LOW_VOL';

    let trend: TrendRegime = 'SIDEWAYS';
    if (i >= trendWindow && candles[i - trendWindow].close > 0) {
      const cumRet = (candles[i].close - candles[i - trendWindow].close) / candles[i - trendWindow].close;
      const denom = Math.max(1e-5, volSeries[i] * Math.sqrt(trendWindow));
      const zTrend = cumRet / denom;
      if (zTrend >= 1.5) trend = 'STRONG_UPTREND';
      else if (zTrend >= 0.45) trend = 'WEAK_UPTREND';
      else if (zTrend <= -1.5) trend = 'STRONG_DOWNTREND';
      else if (zTrend <= -0.45) trend = 'WEAK_DOWNTREND';
      else trend = 'SIDEWAYS';
    }
    out[i] = { trend, vol };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cost Stress Levels (NEVER lowers costs below BASE)
// ---------------------------------------------------------------------------
export type CostStressLevel = 'BASE' | 'STRESS_1_5X' | 'STRESS_2_0X';

export interface StressResult {
  level: CostStressLevel;
  costMultiplier: number;
  trades: number;
  netPnlUsd: number;
  netExpectancyUsd: number;
  sharpeRatio: number;
  maxDrawdownPct: number;
  totalCostsUsd: number;
  survives: boolean;
}

function stressedCosts(base: DiscoveryCostConfig, level: CostStressLevel): DiscoveryCostConfig {
  const mult = level === 'STRESS_2_0X' ? 2.0 : level === 'STRESS_1_5X' ? 1.5 : 1.0;
  return {
    ...base,
    takerFeeBps: base.takerFeeBps * mult,
    makerFeeBps: base.makerFeeBps * mult,
    slippageBps: base.slippageBps * mult,
    spreadBps: base.spreadBps * mult,
    fundingRate8hBps: base.fundingRate8hBps * mult,
    maxBarQuoteVolumePct: level === 'STRESS_2_0X' ? base.maxBarQuoteVolumePct * 0.5 : base.maxBarQuoteVolumePct,
  };
}

// ---------------------------------------------------------------------------
// Phase 4 Records
// ---------------------------------------------------------------------------
export interface RegimePerfRow {
  regime: Phase4RegimeTag;
  trades: number;
  netPnlUsd: number;
  netExpectancyUsd: number;
  winRatePct: number;
}

export interface Phase4StrategyResult {
  id: string;
  kind: 'FACTOR' | 'COMBINATION';
  name: string;
  sourceLibrary: string;
  components: string[];
  description: string;
  timeframe: MarketInterval;
  symbols: string[];
  polarity: 1 | -1;
  paramCount: number;
  complexityPenalty: number;
  validationStatus: ValidationStatus;
  rejectionReasons: string[];
  rankScore: number;
  rank: number | null;
  trainTrades: number;
  trainExpectancyUsd: number;
  valTrades: number;
  valNetPnlUsd: number;
  valExpectancyUsd: number;
  valSharpe: number;
  valMaxDdPct: number;
  holdoutTrades: number;
  holdoutNetPnlUsd: number;
  holdoutExpectancyUsd: number;
  holdoutSharpe: number;
  holdoutMaxDdPct: number;
  combinedOosTrades: number;
  combinedOosNetPnlUsd: number;
  combinedOosExpectancyUsd: number;
  combinedOosSharpe: number;
  combinedOosMaxDdPct: number;
  combinedOosWinRatePct: number;
  combinedOosCostsUsd: number;
  rawPValue: number;
  bhAdjustedQValue: number;
  bootstrapCiLower: number | null;
  bootstrapCiUpper: number | null;
  walkForwardConsistencyPct: number;
  positiveTrendRegimes: number;
  regimeBreakdown: RegimePerfRow[];
  costStress: StressResult[];
  evaluatedAt: string;
}

export interface CorrelationMatrix {
  factorIds: string[];
  values: number[][]; // Pearson correlation [-1, 1]
}

export interface Phase4RunRecord {
  id: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  timeframe: MarketInterval;
  symbols: string[];
  targetBars: number;
  totalUsableBarsPerSymbol: number;
  quarantinedBarsPerSymbol: number;
  holdoutId: string | null;
  holdoutStartIso: string | null;
  holdoutEndIso: string | null;
  factorsTested: number;
  combosTested: number;
  totalHypotheses: number;
  passedCount: number;
  rejectedCount: number;
  insufficientDataCount: number;
  error: string | null;
}

export interface Phase4State {
  version: 1;
  updatedAt: string;
  datasets: HistoricalDatasetMeta[];
  holdoutRegistry: HoldoutRegistryState;
  runs: Phase4RunRecord[];
  results: Phase4StrategyResult[];
  correlationMatrix: CorrelationMatrix | null;
}

const PHASE4_FILE = path.join(DATA_DIR, 'vibe-phase4-state.json');

// ---------------------------------------------------------------------------
// Math & Z-score helpers (strictly causal rolling window)
// ---------------------------------------------------------------------------
function causalZScore(raw: Array<number | null>, win = 40): Array<number | null> {
  const out: Array<number | null> = new Array(raw.length).fill(null);
  for (let i = win - 1; i < raw.length; i++) {
    const vals: number[] = [];
    for (let j = i - win + 1; j <= i; j++) {
      const v = raw[j];
      if (v !== null && Number.isFinite(v)) vals.push(v);
    }
    if (vals.length < Math.floor(win * 0.6)) continue;
    let sum = 0;
    for (const v of vals) sum += v;
    const m = sum / vals.length;
    let vv = 0;
    for (const v of vals) vv += (v - m) * (v - m);
    const sd = Math.sqrt(vv / vals.length);
    const cur = raw[i];
    if (sd > 1e-10 && cur !== null && Number.isFinite(cur)) {
      out[i] = Math.max(-5, Math.min(5, (cur - m) / sd));
    }
  }
  return out;
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (const x of arr) s += x;
  return s / arr.length;
}

function stdPop(arr: number[]): number {
  if (arr.length === 0) return 0;
  const m = mean(arr);
  let s = 0;
  for (const x of arr) s += (x - m) * (x - m);
  return Math.sqrt(s / arr.length);
}

function pearson(a: Array<number | null>, b: Array<number | null>): number {
  let sa = 0;
  let sb = 0;
  let cnt = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const va = a[i];
    const vb = b[i];
    if (va !== null && vb !== null && Number.isFinite(va) && Number.isFinite(vb)) {
      sa += va;
      sb += vb;
      cnt++;
    }
  }
  if (cnt < 30) return 0;
  const ma = sa / cnt;
  const mb = sb / cnt;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const va = a[i];
    const vb = b[i];
    if (va !== null && vb !== null && Number.isFinite(va) && Number.isFinite(vb)) {
      const xa = va - ma;
      const xb = vb - mb;
      num += xa * xb;
      da += xa * xa;
      db += xb * xb;
    }
  }
  const denom = Math.sqrt(da * db);
  return denom > 1e-12 ? Number((num / denom).toFixed(3)) : 0;
}

function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
    );
  return x >= 0 ? r : 2 - r;
}

function barHoursForInterval(interval: MarketInterval): number {
  switch (interval) {
    case '5m':
      return 5 / 60;
    case '15m':
      return 0.25;
    case '1h':
      return 1;
    case '4h':
      return 4;
    case '1d':
      return 24;
    default:
      return 1;
  }
}

interface SimTrade {
  entryTime: number;
  exitTime: number;
  netPnlUsd: number;
  grossPnlUsd: number;
  totalCostsUsd: number;
  trendRegime: TrendRegime;
  volRegime: VolRegime;
}

interface SplitSimSummary {
  trades: SimTrade[];
  netPnlUsd: number;
  netExpectancyUsd: number;
  sharpeRatio: number;
  maxDrawdownPct: number;
  winRatePct: number;
  totalCostsUsd: number;
  equity: number[];
}

function simulateSignalSeries(params: {
  candles: OhlcvCandle[];
  signals: Array<number | null>; // strictly causal signal at index t, entered on t+1 open
  regimes: BarRegime[];
  startIdx: number;
  endIdx: number;
  polarity: 1 | -1;
  timeframe: MarketInterval;
  costs: DiscoveryCostConfig;
  inverseVolScale?: boolean;
  entryThreshold?: number;
}): SplitSimSummary {
  const { candles, signals, regimes, startIdx, endIdx, polarity, timeframe, costs } = params;
  const entryTh = params.entryThreshold ?? costs.zEntryThreshold;
  const slipSpreadRate = (costs.slippageBps + costs.spreadBps / 2) / 10_000;
  const takerRate = costs.takerFeeBps / 10_000;
  const fundingPer8h = costs.fundingRate8hBps / 10_000;
  const barHours = barHoursForInterval(timeframe);
  const barsPerYear = barsPerYearForInterval(timeframe);

  let cash = costs.startingCapitalUsd;
  let peakEq = cash;
  let maxDd = 0;
  const trades: SimTrade[] = [];
  const equity: number[] = [cash];
  let totalCosts = 0;

  let open: {
    side: 'LONG' | 'SHORT';
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    qty: number;
    notionalUsd: number;
    entryFeeUsd: number;
    entrySlipUsd: number;
    entrySpreadUsd: number;
    slPrice: number;
    tpPrice: number;
    trendRegime: TrendRegime;
    volRegime: VolRegime;
  } | null = null;

  const closeOpen = (idx: number, rawExit: number) => {
    if (!open) return;
    const exitPrice =
      open.side === 'LONG' ? rawExit * (1 - slipSpreadRate) : rawExit * (1 + slipSpreadRate);
    const gross =
      open.side === 'LONG' ? (exitPrice - open.entryPrice) * open.qty : (open.entryPrice - exitPrice) * open.qty;
    const exitNotional = exitPrice * open.qty;
    const exitFee = exitNotional * takerRate;
    const exitSlip = exitNotional * (costs.slippageBps / 10_000);
    const exitSpread = exitNotional * (costs.spreadBps / 2 / 10_000);
    const barsHeld = Math.max(1, idx - open.entryIdx);
    const fundingPeriods = Math.floor((barsHeld * barHours) / 8);
    const funding = fundingPeriods * open.notionalUsd * fundingPer8h * (open.side === 'LONG' ? 1 : -1);

    const fees = open.entryFeeUsd + exitFee;
    const slip = open.entrySlipUsd + exitSlip;
    const spread = open.entrySpreadUsd + exitSpread;
    const tradeTotalCost = fees + slip + spread + funding;
    // slippage & spread already baked into entryPrice / exitPrice
    const net = gross - fees - funding;
    cash += gross - exitFee - funding;
    totalCosts += tradeTotalCost;
    if (cash > peakEq) peakEq = cash;
    const dd = peakEq > 0 ? ((peakEq - cash) / peakEq) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    equity.push(cash);

    trades.push({
      entryTime: open.entryTime,
      exitTime: candles[idx].closeTime,
      netPnlUsd: net,
      grossPnlUsd: gross,
      totalCostsUsd: tradeTotalCost,
      trendRegime: open.trendRegime,
      volRegime: open.volRegime,
    });
    open = null;
  };

  for (let t = startIdx; t < endIdx; t++) {
    const bar = candles[t];
    if (open) {
      const barsHeld = t - open.entryIdx;
      // (a) Open gap stop-loss
      if ((open.side === 'LONG' && bar.open <= open.slPrice) || (open.side === 'SHORT' && bar.open >= open.slPrice)) {
        closeOpen(t, bar.open);
      }
      // (b) Open signal reversal from prior closed bar t-1
      const prevS = t - 1 >= startIdx ? signals[t - 1] : null;
      if (open && prevS !== null) {
        const sig = prevS * polarity;
        if (
          (open.side === 'LONG' && sig <= -entryTh * 0.75) ||
          (open.side === 'SHORT' && sig >= entryTh * 0.75)
        ) {
          closeOpen(t, bar.open);
        }
      }
      // (c) Intrabar SL before TP
      if (open) {
        if (open.side === 'LONG') {
          if (bar.low <= open.slPrice) closeOpen(t, open.slPrice);
          else if (bar.high >= open.tpPrice) closeOpen(t, open.tpPrice);
        } else {
          if (bar.high >= open.slPrice) closeOpen(t, open.slPrice);
          else if (bar.low <= open.tpPrice) closeOpen(t, open.tpPrice);
        }
      }
      // (d) Close max hold
      if (open && barsHeld >= costs.maxHoldBars) {
        closeOpen(t, bar.close);
      }
    }

    // Entry at bar t open strictly from t-1 signal
    if (!open && t > startIdx) {
      const prevS = signals[t - 1];
      if (prevS !== null && Number.isFinite(prevS)) {
        const sig = prevS * polarity;
        if (Math.abs(sig) >= entryTh && cash > 50) {
          const side: 'LONG' | 'SHORT' = sig > 0 ? 'LONG' : 'SHORT';
          let scale = 1.0;
          if (params.inverseVolScale) {
            scale = regimes[t - 1].vol === 'HIGH_VOL' ? 0.55 : 1.0;
          }
          const targetNotional = cash * (costs.positionNotionalPct / 100) * scale;
          const prevBar = candles[t - 1];
          const prevQVol = Math.max(0, prevBar.volume * prevBar.close);
          const liqCap = prevQVol > 0 ? prevQVol * (costs.maxBarQuoteVolumePct / 100) : targetNotional;
          const notional = Math.min(targetNotional, liqCap);
          if (notional >= 25) {
            const entryPrice =
              side === 'LONG' ? bar.open * (1 + slipSpreadRate) : bar.open * (1 - slipSpreadRate);
            const qty = notional / entryPrice;
            const entryFeeUsd = notional * takerRate;
            cash -= entryFeeUsd;
            open = {
              side,
              entryIdx: t,
              entryTime: bar.openTime,
              entryPrice,
              qty,
              notionalUsd: notional,
              entryFeeUsd,
              entrySlipUsd: notional * (costs.slippageBps / 10_000),
              entrySpreadUsd: notional * (costs.spreadBps / 2 / 10_000),
              slPrice:
                side === 'LONG'
                  ? entryPrice * (1 - costs.stopLossPct / 100)
                  : entryPrice * (1 + costs.stopLossPct / 100),
              tpPrice:
                side === 'LONG'
                  ? entryPrice * (1 + costs.takeProfitPct / 100)
                  : entryPrice * (1 - costs.takeProfitPct / 100),
              trendRegime: regimes[t - 1].trend,
              volRegime: regimes[t - 1].vol,
            };
          }
        }
      }
    }
  }
  if (open && endIdx > startIdx) {
    closeOpen(endIdx - 1, candles[endIdx - 1].close);
  }

  const netPnlUsd = trades.reduce((s, tr) => s + tr.netPnlUsd, 0);
  const wins = trades.filter((tr) => tr.netPnlUsd > 0).length;
  const rets: number[] = [];
  for (let i = 1; i < equity.length; i++) {
    if (equity[i - 1] > 0) rets.push((equity[i] - equity[i - 1]) / equity[i - 1]);
  }
  const sd = stdPop(rets);
  const tradesPerYear =
    endIdx > startIdx && trades.length > 0
      ? Math.max(1, (trades.length / (endIdx - startIdx)) * barsPerYear)
      : 12;
  const sharpe = sd > 1e-12 ? (mean(rets) / sd) * Math.sqrt(tradesPerYear) : 0;

  return {
    trades,
    netPnlUsd,
    netExpectancyUsd: trades.length > 0 ? netPnlUsd / trades.length : 0,
    sharpeRatio: sharpe,
    maxDrawdownPct: maxDd,
    winRatePct: trades.length > 0 ? (wins / trades.length) * 100 : 0,
    totalCostsUsd: totalCosts,
    equity,
  };
}

function aggregateSplits(items: SplitSimSummary[]): {
  trades: SimTrade[];
  netPnlUsd: number;
  netExpectancyUsd: number;
  sharpeRatio: number;
  maxDrawdownPct: number;
  winRatePct: number;
  totalCostsUsd: number;
  equity: number[];
} {
  const allTrades: SimTrade[] = [];
  let maxDd = 0;
  let totalCosts = 0;
  for (const s of items) {
    allTrades.push(...s.trades);
    if (s.maxDrawdownPct > maxDd) maxDd = s.maxDrawdownPct;
    totalCosts += s.totalCostsUsd;
  }
  allTrades.sort((a, b) => a.exitTime - b.exitTime);
  const equity: number[] = [10_000];
  let eq = 10_000;
  for (const t of allTrades) {
    eq += t.netPnlUsd;
    equity.push(eq);
  }
  const netPnlUsd = allTrades.reduce((s, t) => s + t.netPnlUsd, 0);
  const wins = allTrades.filter((t) => t.netPnlUsd > 0).length;
  const sharpes = items.map((s) => s.sharpeRatio).filter((x) => Number.isFinite(x));
  return {
    trades: allTrades,
    netPnlUsd,
    netExpectancyUsd: allTrades.length > 0 ? netPnlUsd / allTrades.length : 0,
    sharpeRatio: sharpes.length > 0 ? mean(sharpes) : 0,
    maxDrawdownPct: maxDd,
    winRatePct: allTrades.length > 0 ? (wins / allTrades.length) * 100 : 0,
    totalCostsUsd: totalCosts,
    equity,
  };
}

function compute7RegimeBreakdown(trades: SimTrade[]): { rows: RegimePerfRow[]; positiveTrendRegimes: number } {
  const rows: RegimePerfRow[] = [];
  let posTrend = 0;
  for (const tr of ALL_TREND_REGIMES) {
    const sub = trades.filter((t) => t.trendRegime === tr);
    const pnl = sub.reduce((s, t) => s + t.netPnlUsd, 0);
    const wins = sub.filter((t) => t.netPnlUsd > 0).length;
    const exp = sub.length > 0 ? pnl / sub.length : 0;
    if (sub.length >= 5 && exp > 0) posTrend++;
    rows.push({
      regime: tr,
      trades: sub.length,
      netPnlUsd: Number(pnl.toFixed(2)),
      netExpectancyUsd: Number(exp.toFixed(2)),
      winRatePct: sub.length > 0 ? Number(((wins / sub.length) * 100).toFixed(1)) : 0,
    });
  }
  for (const vr of ALL_VOL_REGIMES) {
    const sub = trades.filter((t) => t.volRegime === vr);
    const pnl = sub.reduce((s, t) => s + t.netPnlUsd, 0);
    const wins = sub.filter((t) => t.netPnlUsd > 0).length;
    rows.push({
      regime: vr,
      trades: sub.length,
      netPnlUsd: Number(pnl.toFixed(2)),
      netExpectancyUsd: Number((sub.length > 0 ? pnl / sub.length : 0).toFixed(2)),
      winRatePct: sub.length > 0 ? Number(((wins / sub.length) * 100).toFixed(1)) : 0,
    });
  }
  return { rows, positiveTrendRegimes: posTrend };
}

function computeWfConsistency(trades: SimTrade[], nWin = 6): number {
  if (trades.length < nWin * 2) return 0;
  const sorted = trades.slice().sort((a, b) => a.exitTime - b.exitTime);
  const size = Math.floor(sorted.length / nWin);
  let pos = 0;
  for (let w = 0; w < nWin; w++) {
    const slice = w === nWin - 1 ? sorted.slice(w * size) : sorted.slice(w * size, (w + 1) * size);
    if (slice.reduce((s, t) => s + t.netPnlUsd, 0) > 0) pos++;
  }
  return Number(((pos / nWin) * 100).toFixed(1));
}

function rawPValueFromTrades(trades: SimTrade[]): number {
  if (trades.length < 15) return 1;
  const pnls = trades.map((t) => t.netPnlUsd);
  const m = mean(pnls);
  const sd = stdPop(pnls);
  if (sd <= 1e-12) return 1;
  const tStat = m / (sd / Math.sqrt(pnls.length));
  return Math.max(1e-6, Math.min(1, 0.5 * erfc(tStat / Math.SQRT2)));
}

// ---------------------------------------------------------------------------
// Phase 4 Store
// ---------------------------------------------------------------------------
export class VibePhase4Store {
  private state: Phase4State;
  private running = false;

  constructor() {
    this.state = this.load();
  }

  private load(): Phase4State {
    const empty: Phase4State = {
      version: 1,
      updatedAt: new Date().toISOString(),
      datasets: [],
      holdoutRegistry: loadHoldoutRegistry(),
      runs: [],
      results: [],
      correlationMatrix: null,
    };
    try {
      if (!fs.existsSync(PHASE4_FILE)) return empty;
      const raw = JSON.parse(fs.readFileSync(PHASE4_FILE, 'utf8')) as Partial<Phase4State>;
      return {
        ...empty,
        ...raw,
        datasets: Array.isArray(raw.datasets) ? raw.datasets : [],
        runs: Array.isArray(raw.runs) ? raw.runs : [],
        results: Array.isArray(raw.results) ? raw.results : [],
        holdoutRegistry: loadHoldoutRegistry(),
      };
    } catch {
      return empty;
    }
  }

  private save(): void {
    this.state.updatedAt = new Date().toISOString();
    this.state.holdoutRegistry = loadHoldoutRegistry();
    writeJsonAtomic(PHASE4_FILE, this.state);
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getState(): Phase4State {
    this.state.holdoutRegistry = loadHoldoutRegistry();
    return this.state;
  }

  public async runDeepResearch(opts?: {
    timeframe?: MarketInterval;
    symbols?: string[];
    targetBars?: number;
    costs?: DiscoveryCostConfig;
  }): Promise<Phase4RunRecord> {
    if (this.running) throw new Error('A Phase 4 deep research run is already in progress.');
    this.running = true;
    const startedAt = Date.now();
    const runId = `p4_${crypto.randomUUID().slice(0, 8)}`;
    const timeframe: MarketInterval = opts?.timeframe ?? '4h';
    const symbols = opts?.symbols?.length ? opts.symbols : [...DISCOVERY_SYMBOLS];
    const targetBars = Math.max(500, Math.min(20_000, opts?.targetBars ?? DEFAULT_DEEP_TARGETS[timeframe]));
    const costs = opts?.costs ?? DEFAULT_DISCOVERY_COSTS;

    try {
      const candlesBySym: Record<string, OhlcvCandle[]> = {};
      const regimesBySym: Record<string, BarRegime[]> = {};
      const metas: HistoricalDatasetMeta[] = [];
      let minUsable = Infinity;
      let maxQuarantined = 0;
      let holdoutStartMs = 0;
      let holdoutEndMs = 0;
      const boundsBySym: Record<string, ReturnType<typeof computePhase4SplitBounds>> = {};

      for (const sym of symbols) {
        const ds = await loadHistoricalDataset(sym, timeframe, { targetBars });
        metas.push(ds.meta);
        candlesBySym[sym] = ds.candles;
        regimesBySym[sym] = classifyRegimesCausal(ds.candles, 24, 24);
        const b = computePhase4SplitBounds(
          ds.candles.map((c) => c.openTime),
          timeframe,
          timeframe === '1d' ? 7 : timeframe === '4h' ? 12 : 24
        );
        boundsBySym[sym] = b;
        if (b.totalUsableBars < minUsable) minUsable = b.totalUsableBars;
        const qCount = ds.candles.length - b.totalUsableBars;
        if (qCount > maxQuarantined) maxQuarantined = qCount;
        const hStart = ds.candles[b.holdoutStart]?.openTime ?? 0;
        const hEnd = ds.candles[b.holdoutEnd - 1]?.closeTime ?? 0;
        if (holdoutStartMs === 0 || hStart < holdoutStartMs) holdoutStartMs = hStart;
        if (hEnd > holdoutEndMs) holdoutEndMs = hEnd;
      }

      // Freeze new untouched holdout window BEFORE evaluating strategies
      let holdoutId: string | null = null;
      if (holdoutStartMs > 0 && holdoutEndMs > holdoutStartMs) {
        const frozen = freezeHoldoutWindow({
          timeframe,
          startMs: holdoutStartMs,
          endMs: holdoutEndMs,
          note: `Phase 4 ${timeframe} holdout frozen before strategy selection (strictly non-overlapping with Phase 3 consumed 1h range).`,
        });
        holdoutId = frozen.holdout.id;
      }

      // Merge dataset metadata
      const dsMap = new Map(this.state.datasets.map((d) => [`${d.symbol}:${d.interval}`, d]));
      for (const m of metas) dsMap.set(`${m.symbol}:${m.interval}`, m);
      this.state.datasets = Array.from(dsMap.values());

      // Precompute causal z-scores for every executable alpha on every symbol
      const zByAlphaSym: Record<string, Record<string, Array<number | null>>> = {};
      for (const spec of COMPUTABLE_ALPHAS) {
        zByAlphaSym[spec.id] = {};
        for (const sym of symbols) {
          try {
            const raw = computeAlphaSeries(spec.id, candlesBySym[sym]);
            zByAlphaSym[spec.id][sym] = causalZScore(raw, 40);
          } catch {
            zByAlphaSym[spec.id][sym] = new Array(candlesBySym[sym].length).fill(null);
          }
        }
      }

      // Helper to evaluate any signal function across TRAIN / PURGED_VAL / FROZEN_HOLDOUT
      const evalCandidate = (cfg: {
        id: string;
        kind: 'FACTOR' | 'COMBINATION';
        name: string;
        sourceLibrary: string;
        components: string[];
        description: string;
        paramCount: number;
        getSignalBySym: (sym: string) => Array<number | null>;
        fixedPolarity?: 1 | -1;
        inverseVolScale?: boolean;
        entryThreshold?: number;
      }): Phase4StrategyResult => {
        // 1) Determine polarity strictly on TRAIN split only
        let polarity: 1 | -1 = cfg.fixedPolarity ?? 1;
        if (!cfg.fixedPolarity) {
          const pnlPos = symbols.reduce(
            (s, sym) =>
              s +
              simulateSignalSeries({
                candles: candlesBySym[sym],
                signals: cfg.getSignalBySym(sym),
                regimes: regimesBySym[sym],
                startIdx: boundsBySym[sym].trainStart,
                endIdx: boundsBySym[sym].trainEnd,
                polarity: 1,
                timeframe,
                costs,
                inverseVolScale: cfg.inverseVolScale,
                entryThreshold: cfg.entryThreshold,
              }).netPnlUsd,
            0
          );
          const pnlNeg = symbols.reduce(
            (s, sym) =>
              s +
              simulateSignalSeries({
                candles: candlesBySym[sym],
                signals: cfg.getSignalBySym(sym),
                regimes: regimesBySym[sym],
                startIdx: boundsBySym[sym].trainStart,
                endIdx: boundsBySym[sym].trainEnd,
                polarity: -1,
                timeframe,
                costs,
                inverseVolScale: cfg.inverseVolScale,
                entryThreshold: cfg.entryThreshold,
              }).netPnlUsd,
            0
          );
          polarity = pnlNeg > pnlPos ? -1 : 1;
        }

        const trainAgg = aggregateSplits(
          symbols.map((sym) =>
            simulateSignalSeries({
              candles: candlesBySym[sym],
              signals: cfg.getSignalBySym(sym),
              regimes: regimesBySym[sym],
              startIdx: boundsBySym[sym].trainStart,
              endIdx: boundsBySym[sym].trainEnd,
              polarity,
              timeframe,
              costs,
              inverseVolScale: cfg.inverseVolScale,
              entryThreshold: cfg.entryThreshold,
            })
          )
        );
        const valAgg = aggregateSplits(
          symbols.map((sym) =>
            simulateSignalSeries({
              candles: candlesBySym[sym],
              signals: cfg.getSignalBySym(sym),
              regimes: regimesBySym[sym],
              startIdx: boundsBySym[sym].valStart,
              endIdx: boundsBySym[sym].valEnd,
              polarity,
              timeframe,
              costs,
              inverseVolScale: cfg.inverseVolScale,
              entryThreshold: cfg.entryThreshold,
            })
          )
        );
        const holdAgg = aggregateSplits(
          symbols.map((sym) =>
            simulateSignalSeries({
              candles: candlesBySym[sym],
              signals: cfg.getSignalBySym(sym),
              regimes: regimesBySym[sym],
              startIdx: boundsBySym[sym].holdoutStart,
              endIdx: boundsBySym[sym].holdoutEnd,
              polarity,
              timeframe,
              costs,
              inverseVolScale: cfg.inverseVolScale,
              entryThreshold: cfg.entryThreshold,
            })
          )
        );
        const oosTrades = [...valAgg.trades, ...holdAgg.trades].sort((a, b) => a.exitTime - b.exitTime);
        const oosPnl = valAgg.netPnlUsd + holdAgg.netPnlUsd;
        const oosWins = oosTrades.filter((t) => t.netPnlUsd > 0).length;
        const oosCosts = valAgg.totalCostsUsd + holdAgg.totalCostsUsd;
        const oosEq: number[] = [10_000];
        let runEq = 10_000;
        let peak = 10_000;
        let oosMaxDd = 0;
        for (const t of oosTrades) {
          runEq += t.netPnlUsd;
          oosEq.push(runEq);
          if (runEq > peak) peak = runEq;
          const dd = peak > 0 ? ((peak - runEq) / peak) * 100 : 0;
          if (dd > oosMaxDd) oosMaxDd = dd;
        }
        const oosSharpe = (valAgg.sharpeRatio + holdAgg.sharpeRatio) / 2;
        const bs = bootstrapSharpeCi(oosEq, 10_000, 120, 0.95, 12, 42);
        const rawP = rawPValueFromTrades(oosTrades);
        const wfPct = computeWfConsistency(oosTrades, 6);
        const reg = compute7RegimeBreakdown(oosTrades);

        // Cost stress testing across 1.0x / 1.5x / 2.0x (NEVER lowers costs)
        const stress: StressResult[] = (['BASE', 'STRESS_1_5X', 'STRESS_2_0X'] as CostStressLevel[]).map((lv) => {
          if (lv === 'BASE') {
            return {
              level: lv,
              costMultiplier: 1.0,
              trades: oosTrades.length,
              netPnlUsd: Number(oosPnl.toFixed(2)),
              netExpectancyUsd: Number((oosTrades.length > 0 ? oosPnl / oosTrades.length : 0).toFixed(2)),
              sharpeRatio: Number(oosSharpe.toFixed(2)),
              maxDrawdownPct: Number(oosMaxDd.toFixed(2)),
              totalCostsUsd: Number(oosCosts.toFixed(2)),
              survives: oosTrades.length >= 20 && oosPnl > 0,
            };
          }
          const sc = stressedCosts(costs, lv);
          const sAgg = aggregateSplits(
            symbols.flatMap((sym) => [
              simulateSignalSeries({
                candles: candlesBySym[sym],
                signals: cfg.getSignalBySym(sym),
                regimes: regimesBySym[sym],
                startIdx: boundsBySym[sym].valStart,
                endIdx: boundsBySym[sym].valEnd,
                polarity,
                timeframe,
                costs: sc,
                inverseVolScale: cfg.inverseVolScale,
                entryThreshold: cfg.entryThreshold,
              }),
              simulateSignalSeries({
                candles: candlesBySym[sym],
                signals: cfg.getSignalBySym(sym),
                regimes: regimesBySym[sym],
                startIdx: boundsBySym[sym].holdoutStart,
                endIdx: boundsBySym[sym].holdoutEnd,
                polarity,
                timeframe,
                costs: sc,
                inverseVolScale: cfg.inverseVolScale,
                entryThreshold: cfg.entryThreshold,
              }),
            ])
          );
          return {
            level: lv,
            costMultiplier: lv === 'STRESS_2_0X' ? 2.0 : 1.5,
            trades: sAgg.trades.length,
            netPnlUsd: Number(sAgg.netPnlUsd.toFixed(2)),
            netExpectancyUsd: Number(sAgg.netExpectancyUsd.toFixed(2)),
            sharpeRatio: Number(sAgg.sharpeRatio.toFixed(2)),
            maxDrawdownPct: Number(sAgg.maxDrawdownPct.toFixed(2)),
            totalCostsUsd: Number(sAgg.totalCostsUsd.toFixed(2)),
            survives: sAgg.trades.length >= 20 && sAgg.netPnlUsd > 0,
          };
        });

        const complexityPenalty = Number((cfg.paramCount * 1.8).toFixed(2));
        return {
          id: cfg.id,
          kind: cfg.kind,
          name: cfg.name,
          sourceLibrary: cfg.sourceLibrary,
          components: cfg.components,
          description: cfg.description,
          timeframe,
          symbols,
          polarity,
          paramCount: cfg.paramCount,
          complexityPenalty,
          validationStatus: 'REJECTED',
          rejectionReasons: [],
          rankScore: 0,
          rank: null,
          trainTrades: trainAgg.trades.length,
          trainExpectancyUsd: Number(trainAgg.netExpectancyUsd.toFixed(2)),
          valTrades: valAgg.trades.length,
          valNetPnlUsd: Number(valAgg.netPnlUsd.toFixed(2)),
          valExpectancyUsd: Number(valAgg.netExpectancyUsd.toFixed(2)),
          valSharpe: Number(valAgg.sharpeRatio.toFixed(2)),
          valMaxDdPct: Number(valAgg.maxDrawdownPct.toFixed(2)),
          holdoutTrades: holdAgg.trades.length,
          holdoutNetPnlUsd: Number(holdAgg.netPnlUsd.toFixed(2)),
          holdoutExpectancyUsd: Number(holdAgg.netExpectancyUsd.toFixed(2)),
          holdoutSharpe: Number(holdAgg.sharpeRatio.toFixed(2)),
          holdoutMaxDdPct: Number(holdAgg.maxDrawdownPct.toFixed(2)),
          combinedOosTrades: oosTrades.length,
          combinedOosNetPnlUsd: Number(oosPnl.toFixed(2)),
          combinedOosExpectancyUsd: Number((oosTrades.length > 0 ? oosPnl / oosTrades.length : 0).toFixed(2)),
          combinedOosSharpe: Number(oosSharpe.toFixed(2)),
          combinedOosMaxDdPct: Number(oosMaxDd.toFixed(2)),
          combinedOosWinRatePct: Number((oosTrades.length > 0 ? (oosWins / oosTrades.length) * 100 : 0).toFixed(1)),
          combinedOosCostsUsd: Number(oosCosts.toFixed(2)),
          rawPValue: Number(rawP.toFixed(6)),
          bhAdjustedQValue: 1,
          bootstrapCiLower: bs.ok ? Number(bs.ciLower.toFixed(3)) : null,
          bootstrapCiUpper: bs.ok ? Number(bs.ciUpper.toFixed(3)) : null,
          walkForwardConsistencyPct: wfPct,
          positiveTrendRegimes: reg.positiveTrendRegimes,
          regimeBreakdown: reg.rows,
          costStress: stress,
          evaluatedAt: new Date().toISOString(),
        };
      };

      // 2) Evaluate all individual executable factors
      const factorResults: Phase4StrategyResult[] = [];
      for (const spec of COMPUTABLE_ALPHAS as ComputableAlphaSpec[]) {
        factorResults.push(
          evalCandidate({
            id: `p4f_${timeframe}_${spec.id}`,
            kind: 'FACTOR',
            name: spec.id,
            sourceLibrary: spec.zoo,
            components: [spec.id],
            description: spec.formula,
            paramCount: 1,
            getSignalBySym: (sym) => zByAlphaSym[spec.id][sym],
          })
        );
      }

      // 3) Nested combination selection strictly from TRAIN expectancy (NEVER peeks at Val or Holdout!)
      const trainRanked = factorResults
        .filter((r) => r.trainTrades >= 15)
        .slice()
        .sort((a, b) => b.trainExpectancyUsd - a.trainExpectancyUsd);
      const top1 = trainRanked[0];
      const topTrend = trainRanked.find((r) => r.sourceLibrary === 'qlib158' || r.name.includes('roc') || r.name.includes('ma') || r.name.includes('beta'));
      const topRev = trainRanked.find((r) => r.name.includes('alpha101') || r.name.includes('kup') || r.name.includes('klow') || r.name.includes('rsv'));
      const topVolConfirm = trainRanked.find((r) => r.name.includes('vma') || r.name.includes('wvma') || r.name.includes('011') || r.name.includes('043'));

      const comboResults: Phase4StrategyResult[] = [];
      if (top1 && topTrend && topRev) {
        // Combo 1: Trend + Momentum confirmation (requires agreement)
        if (top1.name !== topTrend.name) {
          comboResults.push(
            evalCandidate({
              id: `p4c_${timeframe}_trend_mom`,
              kind: 'COMBINATION',
              name: 'combo_trend_mom',
              sourceLibrary: 'ensemble',
              components: [top1.name, topTrend.name],
              description: `Agreement confirmation: ${top1.name} (${top1.polarity}) + ${topTrend.name} (${topTrend.polarity})`,
              paramCount: 3,
              fixedPolarity: 1,
              getSignalBySym: (sym) => {
                const a = zByAlphaSym[top1.name][sym];
                const b = zByAlphaSym[topTrend.name][sym];
                return a.map((va, i) => {
                  const vb = b[i];
                  if (va === null || vb === null) return null;
                  const sa = va * top1.polarity;
                  const sb = vb * topTrend.polarity;
                  return Math.sign(sa) === Math.sign(sb) ? (sa + sb) / 2 : 0;
                });
              },
            })
          );
        }

        // Combo 2: Momentum + Reversal blend
        if (top1.name !== topRev.name) {
          comboResults.push(
            evalCandidate({
              id: `p4c_${timeframe}_mom_rev`,
              kind: 'COMBINATION',
              name: 'combo_mom_rev',
              sourceLibrary: 'ensemble',
              components: [top1.name, topRev.name],
              description: `50/50 blend: ${top1.name} (${top1.polarity}) + ${topRev.name} (${topRev.polarity})`,
              paramCount: 3,
              fixedPolarity: 1,
              getSignalBySym: (sym) => {
                const a = zByAlphaSym[top1.name][sym];
                const b = zByAlphaSym[topRev.name][sym];
                return a.map((va, i) => {
                  const vb = b[i];
                  if (va === null || vb === null) return null;
                  return 0.5 * (va * top1.polarity) + 0.5 * (vb * topRev.polarity);
                });
              },
            })
          );
        }

        // Combo 3: Volatility-filtered top factor (blocks HIGH_VOL entries)
        comboResults.push(
          evalCandidate({
            id: `p4c_${timeframe}_vol_filter`,
            kind: 'COMBINATION',
            name: 'combo_vol_filter',
            sourceLibrary: 'ensemble',
            components: [top1.name, 'LOW_VOL_FILTER'],
            description: `${top1.name} gated to LOW_VOL causal regime only`,
            paramCount: 2,
            fixedPolarity: top1.polarity,
            getSignalBySym: (sym) => {
              const a = zByAlphaSym[top1.name][sym];
              const rg = regimesBySym[sym];
              return a.map((va, i) => (va !== null && rg[i].vol === 'LOW_VOL' ? va : 0));
            },
          })
        );

        // Combo 4: Volume-confirmed top factor
        if (topVolConfirm && topVolConfirm.name !== top1.name) {
          comboResults.push(
            evalCandidate({
              id: `p4c_${timeframe}_vol_confirm`,
              kind: 'COMBINATION',
              name: 'combo_vol_confirm',
              sourceLibrary: 'ensemble',
              components: [top1.name, topVolConfirm.name],
              description: `Volume-confirmed: ${top1.name} weighted by ${topVolConfirm.name}`,
              paramCount: 3,
              fixedPolarity: 1,
              getSignalBySym: (sym) => {
                const a = zByAlphaSym[top1.name][sym];
                const b = zByAlphaSym[topVolConfirm.name][sym];
                return a.map((va, i) => {
                  const vb = b[i];
                  if (va === null || vb === null) return null;
                  return Math.sign(va * top1.polarity) === Math.sign(vb * topVolConfirm.polarity)
                    ? va * top1.polarity
                    : 0;
                });
              },
            })
          );
        }

        // Combo 5: Regime-adaptive switch (trend factor in trend regimes, reversal in sideways)
        comboResults.push(
          evalCandidate({
            id: `p4c_${timeframe}_regime_adaptive`,
            kind: 'COMBINATION',
            name: 'combo_regime_adaptive',
            sourceLibrary: 'ensemble',
            components: [topTrend.name, topRev.name, 'REGIME_SWITCH'],
            description: `Causal switch: ${topTrend.name} in trending regimes, ${topRev.name} in sideways`,
            paramCount: 4,
            fixedPolarity: 1,
            getSignalBySym: (sym) => {
              const trS = zByAlphaSym[topTrend.name][sym];
              const rvS = zByAlphaSym[topRev.name][sym];
              const rg = regimesBySym[sym];
              return trS.map((vt, i) => {
                const vr = rvS[i];
                if (rg[i].trend === 'SIDEWAYS') return vr !== null ? vr * topRev.polarity : null;
                return vt !== null ? vt * topTrend.polarity : null;
              });
            },
          })
        );

        // Combo 6: Risk-adjusted inverse-vol sizing on top TRAIN factor
        comboResults.push(
          evalCandidate({
            id: `p4c_${timeframe}_risk_sized`,
            kind: 'COMBINATION',
            name: 'combo_risk_sized_top',
            sourceLibrary: 'ensemble',
            components: [top1.name, 'INV_VOL_SIZING'],
            description: `${top1.name} with 0.55x position sizing in HIGH_VOL regime`,
            paramCount: 2,
            fixedPolarity: top1.polarity,
            inverseVolScale: true,
            getSignalBySym: (sym) => zByAlphaSym[top1.name][sym],
          })
        );
      }

      // 4) Multiple-testing BH-FDR over COMBINED pool (ALL factors + ALL combinations!)
      const allResults = [...factorResults, ...comboResults];
      const qVals = benjaminiHochbergAdjust(allResults.map((r) => r.rawPValue));
      let passedCount = 0;
      let rejectedCount = 0;
      let insufficientDataCount = 0;

      for (let i = 0; i < allResults.length; i++) {
        const r = allResults[i];
        r.bhAdjustedQValue = Number(qVals[i].toFixed(4));
        const reasons: string[] = [];

        if (r.combinedOosTrades < 25 || r.holdoutTrades < 10) {
          if (r.combinedOosTrades < 25) reasons.push(`Insufficient OOS trades (${r.combinedOosTrades} < 25).`);
          if (r.holdoutTrades < 10) reasons.push(`Insufficient frozen holdout trades (${r.holdoutTrades} < 10).`);
          r.validationStatus = 'INSUFFICIENT_DATA';
          insufficientDataCount++;
        } else {
          if (r.combinedOosExpectancyUsd <= 0) reasons.push(`Negative OOS expectancy ($${r.combinedOosExpectancyUsd.toFixed(2)}).`);
          if (r.holdoutExpectancyUsd <= 0) reasons.push(`Negative frozen holdout expectancy ($${r.holdoutExpectancyUsd.toFixed(2)}).`);
          if (r.combinedOosSharpe < 0.5) reasons.push(`OOS Sharpe below 0.50 (${r.combinedOosSharpe.toFixed(2)}).`);
          if (r.combinedOosMaxDdPct > 20) reasons.push(`OOS max drawdown exceeds 20% (${r.combinedOosMaxDdPct.toFixed(1)}%).`);
          if (r.bootstrapCiLower === null || r.bootstrapCiLower <= 0) {
            reasons.push(`Bootstrap 95% Sharpe CI lower <= 0 (${r.bootstrapCiLower ?? 'n/a'}).`);
          }
          if (r.bhAdjustedQValue >= 0.1) {
            reasons.push(`Fails BH-FDR over ${allResults.length} hypotheses (q=${r.bhAdjustedQValue.toFixed(3)} >= 0.10).`);
          }
          if (r.walkForwardConsistencyPct < 50) {
            reasons.push(`Walk-forward consistency < 50% (${r.walkForwardConsistencyPct.toFixed(0)}%).`);
          }
          if (r.positiveTrendRegimes < 2) {
            reasons.push(`Profitable in fewer than 2 trend regimes (${r.positiveTrendRegimes}/5).`);
          }
          const stress15 = r.costStress.find((s) => s.level === 'STRESS_1_5X');
          if (!stress15 || !stress15.survives) {
            reasons.push('Does not remain profitable under 1.5x transaction-cost stress.');
          }

          if (reasons.length === 0) {
            r.validationStatus = 'PASSED';
            passedCount++;
          } else {
            r.validationStatus = 'REJECTED';
            rejectedCount++;
          }
        }
        r.rejectionReasons = reasons;

        // Complexity-penalized transparent ranking score
        r.rankScore =
          r.validationStatus === 'INSUFFICIENT_DATA'
            ? -100
            : Number(
                (
                  Math.max(-40, Math.min(40, r.combinedOosExpectancyUsd * 0.4)) +
                  Math.max(-20, Math.min(25, r.combinedOosSharpe * 6)) -
                  r.combinedOosMaxDdPct * 1.2 +
                  (r.walkForwardConsistencyPct / 100) * 10 +
                  r.positiveTrendRegimes * 2.5 -
                  r.bhAdjustedQValue * 25 -
                  r.complexityPenalty
                ).toFixed(2)
              );
      }

      // 5) Pairwise factor correlation matrix for top 10 factors (on first symbol)
      const top10Ids = factorResults
        .slice()
        .sort((a, b) => b.rankScore - a.rankScore)
        .slice(0, 10)
        .map((r) => r.name);
      const refSym = symbols[0];
      const corrMatrix: CorrelationMatrix = {
        factorIds: top10Ids,
        values: top10Ids.map((idA) =>
          top10Ids.map((idB) => (idA === idB ? 1 : pearson(zByAlphaSym[idA][refSym], zByAlphaSym[idB][refSym])))
        ),
      };

      // Rank merged results
      const merged = [
        ...allResults,
        ...this.state.results.filter((x) => x.timeframe !== timeframe),
      ].sort((a, b) => b.rankScore - a.rankScore);
      merged.forEach((r, idx) => {
        r.rank = idx + 1;
      });
      this.state.results = merged;
      this.state.correlationMatrix = corrMatrix;

      if (holdoutId) recordHoldoutEvaluation(holdoutId);

      const runRec: Phase4RunRecord = {
        id: runId,
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        timeframe,
        symbols,
        targetBars,
        totalUsableBarsPerSymbol: Number.isFinite(minUsable) ? minUsable : 0,
        quarantinedBarsPerSymbol: maxQuarantined,
        holdoutId,
        holdoutStartIso: holdoutStartMs ? new Date(holdoutStartMs).toISOString() : null,
        holdoutEndIso: holdoutEndMs ? new Date(holdoutEndMs).toISOString() : null,
        factorsTested: factorResults.length,
        combosTested: comboResults.length,
        totalHypotheses: allResults.length,
        passedCount,
        rejectedCount,
        insufficientDataCount,
        error: null,
      };
      this.state.runs = [runRec, ...this.state.runs].slice(0, 30);
      this.save();
      return runRec;
    } catch (err) {
      const runRec: Phase4RunRecord = {
        id: runId,
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        timeframe,
        symbols,
        targetBars,
        totalUsableBarsPerSymbol: 0,
        quarantinedBarsPerSymbol: 0,
        holdoutId: null,
        holdoutStartIso: null,
        holdoutEndIso: null,
        factorsTested: 0,
        combosTested: 0,
        totalHypotheses: 0,
        passedCount: 0,
        rejectedCount: 0,
        insufficientDataCount: 0,
        error: err instanceof Error ? err.message : String(err),
      };
      this.state.runs = [runRec, ...this.state.runs].slice(0, 30);
      this.save();
      throw err;
    } finally {
      this.running = false;
    }
  }
}
