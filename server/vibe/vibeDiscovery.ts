import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import { loadHistoricalDataset, type HistoricalDatasetMeta } from './vibeHistory.ts';
import {
  barsPerYearForInterval,
  bootstrapSharpeCi,
  COMPUTABLE_ALPHAS,
  computeAlphaSeries,
  monteCarloTest,
  type ComputableAlphaSpec,
} from './vibeQuant.ts';
import { listVibeAlphas, type VibeAlphaMeta } from './vibeService.ts';

export type LifecycleState =
  | 'DISCOVERED'
  | 'RESEARCHING'
  | 'BACKTESTING'
  | 'VALIDATING'
  | 'PAPER_CANDIDATE'
  | 'PAPER_ACTIVE'
  | 'PAUSED'
  | 'REJECTED'
  | 'RETIRED';

export type ValidationStatus = 'PASSED' | 'REJECTED' | 'INSUFFICIENT_DATA';

export type FactorExecutionStatus =
  | 'EXECUTABLE'
  | 'MISSING_INPUT_DATA'
  | 'UNSUPPORTED_CROSS_SECTIONAL'
  | 'NOT_PORTED';

export interface FactorCatalogEntry {
  id: string;
  zoo: string;
  nickname: string | null;
  formula: string;
  requiredInputs: string[];
  extrasRequired: string[];
  executionStatus: FactorExecutionStatus;
  reason: string;
}

export interface DiscoveryCostConfig {
  takerFeeBps: number;
  makerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  fundingRate8hBps: number;
  maxBarQuoteVolumePct: number; // liquidity constraint
  startingCapitalUsd: number;
  positionNotionalPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  maxHoldBars: number;
  zWindow: number;
  zEntryThreshold: number;
  embargoBars: number;
}

export const DEFAULT_DISCOVERY_COSTS: DiscoveryCostConfig = {
  takerFeeBps: 5,
  makerFeeBps: 2,
  slippageBps: 3,
  spreadBps: 2,
  fundingRate8hBps: 1,
  maxBarQuoteVolumePct: 1.0,
  startingCapitalUsd: 10_000,
  positionNotionalPct: 20,
  stopLossPct: 2.0,
  takeProfitPct: 3.5,
  maxHoldBars: 24,
  zWindow: 40,
  zEntryThreshold: 1.5,
  embargoBars: 12,
};

export interface DiscoveryTrade {
  id: string;
  split: 'TRAIN' | 'VALIDATION' | 'FINAL_TEST';
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  partialFillRatio: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageUsd: number;
  spreadUsd: number;
  fundingUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  netPnlPct: number;
  exitReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'STOP_LOSS_GAP' | 'MAX_HOLD' | 'SIGNAL_EXIT' | 'END_OF_SPLIT';
  regime: 'TRENDING_HIGH_VOL' | 'TRENDING_LOW_VOL' | 'RANGING_HIGH_VOL' | 'RANGING_LOW_VOL';
}

export interface SplitMetrics {
  split: 'TRAIN' | 'VALIDATION' | 'FINAL_TEST';
  bars: number;
  trades: number;
  meanTradeReturnPct: number;
  volatilityPct: number;
  grossPnlUsd: number;
  netPnlUsd: number;
  netRoiPct: number;
  netExpectancyUsd: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  profitFactor: number | null;
  winRatePct: number;
  avgWinUsd: number | null;
  avgLossUsd: number | null;
  totalCostsUsd: number;
  feesUsd: number;
  slippageUsd: number;
  spreadUsd: number;
  fundingUsd: number;
  exposurePct: number;
  turnoverX: number;
  partialFillCount: number;
  equityCurve: Array<{ time: number; equityUsd: number; drawdownPct: number }>;
  monthlyReturns: Array<{ month: string; netPnlUsd: number; returnPct: number; trades: number }>;
}

export interface DiscoveredStrategyRecord {
  id: string;
  alphaId: string;
  nickname: string;
  sourceLibrary: string;
  formula: string;
  requiredInputs: string[];
  symbols: string[];
  timeframe: MarketInterval;
  polarity: 1 | -1; // determined strictly on TRAIN split only
  lifecycle: LifecycleState;
  validationStatus: ValidationStatus;
  rejectionReasons: string[];
  rankScore: number;
  rank: number | null;
  sampleBars: number;
  dataCoveragePct: number;
  informationCoefficient: number | null; // Spearman IC on OOS
  icStability: number | null; // ICIR on OOS
  train: SplitMetrics;
  validation: SplitMetrics;
  finalTest: SplitMetrics;
  combinedOos: {
    trades: number;
    netPnlUsd: number;
    netRoiPct: number;
    netExpectancyUsd: number;
    sharpeRatio: number;
    sortinoRatio: number;
    maxDrawdownPct: number;
    winRatePct: number;
    profitFactor: number | null;
    totalCostsUsd: number;
    turnoverX: number;
  };
  validationChecks: {
    embargoBars: number;
    rawPValue: number;
    bhAdjustedQValue: number;
    bootstrapSharpeCiLower: number | null;
    bootstrapSharpeCiUpper: number | null;
    bootstrapProbPositive: number | null;
    monteCarloPValueSharpe: number | null;
    walkForwardProfitableWindows: number;
    walkForwardTotalWindows: number;
    walkForwardConsistencyPct: number;
    symbolStabilityScore: number;
  };
  symbolBreakdown: Array<{
    symbol: string;
    trades: number;
    netPnlUsd: number;
    netExpectancyUsd: number;
    winRatePct: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    dataCoveragePct: number;
  }>;
  regimeBreakdown: Array<{
    regime: DiscoveryTrade['regime'];
    trades: number;
    netPnlUsd: number;
    winRatePct: number;
    netExpectancyUsd: number;
  }>;
  oosTrades: DiscoveryTrade[]; // capped recent OOS trades for inspection
  equityCurve: Array<{ time: number; equityUsd: number; drawdownPct: number; split: 'VALIDATION' | 'FINAL_TEST' }>;
  monthlyPerformance: Array<{ month: string; netPnlUsd: number; returnPct: number; trades: number }>;
  userApprovedForPaper: boolean;
  approvedAt: string | null;
  allocationPct: number;
  evaluatedAt: string;
  costModel: DiscoveryCostConfig;
}

export interface DiscoveryRunRecord {
  id: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  trigger: 'manual' | 'scheduler';
  symbols: string[];
  timeframes: MarketInterval[];
  factorsRequested: number;
  factorsEvaluated: number;
  passedCount: number;
  rejectedCount: number;
  insufficientDataCount: number;
  dataSources: Record<string, string>;
  error: string | null;
}

export interface DiscoveryPersistedState {
  version: 1;
  updatedAt: string;
  catalogCoverage: {
    totalIndexed: number;
    executableCount: number;
    missingInputCount: number;
    crossSectionalCount: number;
    notPortedCount: number;
    byZoo: Record<string, { indexed: number; executable: number; missingInput: number; crossSectional: number; notPorted: number }>;
  };
  strategies: DiscoveredStrategyRecord[];
  runs: DiscoveryRunRecord[];
  datasets: HistoricalDatasetMeta[];
  costModel: DiscoveryCostConfig;
}

const DISCOVERY_STATE_FILE = path.join(DATA_DIR, 'vibe-discovery-state.json');

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------
function mean(a: number[]): number {
  if (a.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}

function stdPop(a: number[]): number {
  if (a.length === 0) return 0;
  const m = mean(a);
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - m;
    s += d * d;
  }
  return Math.sqrt(s / a.length);
}

function downsideDev(a: number[]): number {
  if (a.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < 0) s += a[i] * a[i];
  }
  return Math.sqrt(s / a.length);
}

function pearson(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 10) return null;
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
  return den <= 1e-12 ? null : num / den;
}

function spearman(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 10) return null;
  const rank = (arr: number[]) => {
    const idx = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const r = new Array<number>(arr.length);
    for (let i = 0; i < idx.length; i++) r[idx[i].i] = i + 1;
    return r;
  };
  return pearson(rank(x), rank(y));
}

function causalZScores(raw: Array<number | null>, window: number): Array<number | null> {
  const out = new Array<number | null>(raw.length).fill(null);
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (v === null || !Number.isFinite(v)) continue;
    const hist: number[] = [];
    for (let k = Math.max(0, i + 1 - window); k <= i; k++) {
      const hv = raw[k];
      if (hv !== null && Number.isFinite(hv)) hist.push(hv);
    }
    if (hist.length < 12) continue;
    const sd = stdPop(hist);
    out[i] = sd > 1e-12 ? (v - mean(hist)) / sd : 0;
  }
  return out;
}

function classifyRegime(candles: OhlcvCandle[], idx: number): DiscoveryTrade['regime'] {
  const start = Math.max(0, idx - 20);
  if (idx - start < 10) return 'RANGING_LOW_VOL';
  const rets: number[] = [];
  for (let i = start + 1; i <= idx; i++) {
    if (candles[i - 1].close > 0) rets.push((candles[i].close - candles[i - 1].close) / candles[i - 1].close);
  }
  const vol = stdPop(rets);
  const netMove = Math.abs(candles[idx].close - candles[start].close);
  let pathLen = 0;
  for (let i = start + 1; i <= idx; i++) pathLen += Math.abs(candles[i].close - candles[i - 1].close);
  const er = pathLen > 1e-12 ? netMove / pathLen : 0;
  const trending = er >= 0.3;
  const highVol = vol >= 0.012;
  if (trending && highVol) return 'TRENDING_HIGH_VOL';
  if (trending) return 'TRENDING_LOW_VOL';
  if (highVol) return 'RANGING_HIGH_VOL';
  return 'RANGING_LOW_VOL';
}

function intervalHours(interval: MarketInterval): number {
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

/**
 * Benjamini-Hochberg False Discovery Rate (FDR) adjustment across M hypotheses.
 */
export function benjaminiHochbergAdjust(pValues: number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, i) => ({ p: Math.max(0, Math.min(1, Number.isFinite(p) ? p : 1)), i }));
  indexed.sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m).fill(1);
  let runningMin = 1;
  for (let rank = m; rank >= 1; rank--) {
    const item = indexed[rank - 1];
    const q = Math.min(1, (item.p * m) / rank);
    runningMin = Math.min(runningMin, q);
    adjusted[item.i] = Number(runningMin.toFixed(6));
  }
  return adjusted;
}

// ---------------------------------------------------------------------------
// Chronological Train / Embargo / Validation / Embargo / Final Test Split
// ---------------------------------------------------------------------------
export interface ChronologicalSplitBounds {
  trainStart: number;
  trainEnd: number; // exclusive
  valStart: number;
  valEnd: number; // exclusive
  testStart: number;
  testEnd: number; // exclusive
  embargoBars: number;
}

export function computeSplitBounds(totalBars: number, embargoBars = 12): ChronologicalSplitBounds {
  const emb = Math.max(4, Math.min(48, Math.round(embargoBars)));
  const trainEnd = Math.floor(totalBars * 0.55);
  const valStart = Math.min(totalBars, trainEnd + emb);
  const valEnd = Math.min(totalBars, valStart + Math.floor(totalBars * 0.25));
  const testStart = Math.min(totalBars, valEnd + emb);
  return {
    trainStart: 0,
    trainEnd,
    valStart,
    valEnd,
    testStart,
    testEnd: totalBars,
    embargoBars: emb,
  };
}

// ---------------------------------------------------------------------------
// Causal, Realistic Trade Simulator (zero look-ahead: signal t -> enter t+1 open)
// ---------------------------------------------------------------------------
function simulateSplit(params: {
  split: 'TRAIN' | 'VALIDATION' | 'FINAL_TEST';
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  zScores: Array<number | null>;
  polarity: 1 | -1;
  startIdx: number;
  endIdx: number;
  costs: DiscoveryCostConfig;
}): { metrics: SplitMetrics; trades: DiscoveryTrade[] } {
  const { split, symbol, interval, candles, zScores, polarity, startIdx, endIdx, costs } = params;
  const barHours = intervalHours(interval);
  const slipSpreadRate = (costs.slippageBps + costs.spreadBps / 2) / 10_000;
  const takerRate = costs.takerFeeBps / 10_000;
  const fundingPer8h = costs.fundingRate8hBps / 10_000;
  const bpy = barsPerYearForInterval(interval);

  let cash = costs.startingCapitalUsd;
  let peak = cash;
  let maxDdPct = 0;
  let barsExposed = 0;
  let totalTradedNotional = 0;
  let partialFillCount = 0;

  interface OpenPos {
    side: 'LONG' | 'SHORT';
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    quantity: number;
    notionalUsd: number;
    partialFillRatio: number;
    entryFeeUsd: number;
    entrySlippageUsd: number;
    entrySpreadUsd: number;
    stopLossPrice: number;
    takeProfitPrice: number;
    regime: DiscoveryTrade['regime'];
  }

  let open: OpenPos | null = null;
  const trades: DiscoveryTrade[] = [];
  const equityCurve: SplitMetrics['equityCurve'] = [];
  const barReturns: number[] = [];
  let prevEq = cash;

  const closeOpen = (
    idx: number,
    rawExitPrice: number,
    exitReason: DiscoveryTrade['exitReason']
  ) => {
    if (!open) return;
    const exitPrice =
      open.side === 'LONG' ? rawExitPrice * (1 - slipSpreadRate) : rawExitPrice * (1 + slipSpreadRate);
    const exitNotional = open.quantity * exitPrice;
    const grossPnlUsd =
      open.side === 'LONG'
        ? (exitPrice - open.entryPrice) * open.quantity
        : (open.entryPrice - exitPrice) * open.quantity;
    const exitFeeUsd = exitNotional * takerRate;
    const exitSlippageUsd = exitNotional * (costs.slippageBps / 10_000);
    const exitSpreadUsd = exitNotional * (costs.spreadBps / 2 / 10_000);
    const barsHeld = Math.max(1, idx - open.entryIdx);
    const fundingPeriods = Math.floor((barsHeld * barHours) / 8);
    // Side-aware perp funding: positive rate -> LONG pays, SHORT receives
    const fundingUsd = fundingPeriods * open.notionalUsd * fundingPer8h * (open.side === 'LONG' ? 1 : -1);

    const feesUsd = open.entryFeeUsd + exitFeeUsd;
    const slippageUsd = open.entrySlippageUsd + exitSlippageUsd;
    const spreadUsd = open.entrySpreadUsd + exitSpreadUsd;
    const totalCostsUsd = feesUsd + slippageUsd + spreadUsd + fundingUsd;
    const netPnlUsd = grossPnlUsd - feesUsd - fundingUsd;
    // entryFeeUsd already deducted from cash on entry; slippage/spread already in entryPrice/exitPrice
    cash += grossPnlUsd - exitFeeUsd - fundingUsd;
    totalTradedNotional += exitNotional;

    trades.push({
      id: `dtr_${symbol}_${split}_${idx}_${trades.length}`,
      split,
      symbol,
      side: open.side,
      entryTime: open.entryTime,
      exitTime: candles[idx].closeTime,
      entryPrice: Number(open.entryPrice.toFixed(6)),
      exitPrice: Number(exitPrice.toFixed(6)),
      notionalUsd: Number(open.notionalUsd.toFixed(2)),
      partialFillRatio: Number(open.partialFillRatio.toFixed(3)),
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      feesUsd: Number(feesUsd.toFixed(4)),
      slippageUsd: Number(slippageUsd.toFixed(4)),
      spreadUsd: Number(spreadUsd.toFixed(4)),
      fundingUsd: Number(fundingUsd.toFixed(4)),
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      netPnlPct: open.notionalUsd > 0 ? Number(((netPnlUsd / open.notionalUsd) * 100).toFixed(4)) : 0,
      exitReason,
      regime: open.regime,
    });
    open = null;
  };

  for (let t = startIdx; t < endIdx; t++) {
    const bar = candles[t];
    // 1) Check exits on current bar in chronological order:
    //    (a) open-price gap SL, (b) open-price signal reversal from prior closed bar t-1,
    //    (c) intrabar SL before TP (conservative), (d) close-price MAX_HOLD.
    if (open) {
      barsExposed++;
      const barsHeld = t - open.entryIdx;
      if (open.side === 'LONG' && bar.open <= open.stopLossPrice) {
        closeOpen(t, bar.open, 'STOP_LOSS_GAP');
      } else if (open.side === 'SHORT' && bar.open >= open.stopLossPrice) {
        closeOpen(t, bar.open, 'STOP_LOSS_GAP');
      }
      const prevZ = t - 1 >= startIdx ? zScores[t - 1] : null;
      if (open && prevZ !== null) {
        const sig = prevZ * polarity;
        if (
          (open.side === 'LONG' && sig <= -costs.zEntryThreshold * 0.75) ||
          (open.side === 'SHORT' && sig >= costs.zEntryThreshold * 0.75)
        ) {
          closeOpen(t, bar.open, 'SIGNAL_EXIT');
        }
      }
      if (open) {
        if (open.side === 'LONG') {
          if (bar.low <= open.stopLossPrice) closeOpen(t, open.stopLossPrice, 'STOP_LOSS');
          else if (bar.high >= open.takeProfitPrice) closeOpen(t, open.takeProfitPrice, 'TAKE_PROFIT');
        } else {
          if (bar.high >= open.stopLossPrice) closeOpen(t, open.stopLossPrice, 'STOP_LOSS');
          else if (bar.low <= open.takeProfitPrice) closeOpen(t, open.takeProfitPrice, 'TAKE_PROFIT');
        }
      }
      if (open && barsHeld >= costs.maxHoldBars) {
        closeOpen(t, bar.close, 'MAX_HOLD');
      }
    }

    // 2) Entry on bar t OPEN strictly from PRIOR closed bar t-1 signal (NO look-ahead!)
    if (!open && t > startIdx && t - 1 >= startIdx) {
      const prevZ = zScores[t - 1];
      if (prevZ !== null && Number.isFinite(prevZ)) {
        const sig = prevZ * polarity;
        if (Math.abs(sig) >= costs.zEntryThreshold && cash > 50) {
          const side: 'LONG' | 'SHORT' = sig > 0 ? 'LONG' : 'SHORT';
          const targetNotional = cash * (costs.positionNotionalPct / 100);
          // Liquidity constraint: cap at maxBarQuoteVolumePct of prior bar quote volume
          const prevBar = candles[t - 1];
          const prevQuoteVol = Math.max(0, prevBar.volume * prevBar.close);
          const liqCap = prevQuoteVol > 0 ? prevQuoteVol * (costs.maxBarQuoteVolumePct / 100) : targetNotional;
          const notionalUsd = Math.min(targetNotional, liqCap);
          if (notionalUsd >= 25) {
            const partialFillRatio = targetNotional > 0 ? Math.min(1, notionalUsd / targetNotional) : 1;
            if (partialFillRatio < 0.999) partialFillCount++;
            const entryPrice =
              side === 'LONG' ? bar.open * (1 + slipSpreadRate) : bar.open * (1 - slipSpreadRate);
            const quantity = notionalUsd / entryPrice;
            const entryFeeUsd = notionalUsd * takerRate;
            cash -= entryFeeUsd;
            totalTradedNotional += notionalUsd;
            open = {
              side,
              entryIdx: t,
              entryTime: bar.openTime,
              entryPrice,
              quantity,
              notionalUsd,
              partialFillRatio,
              entryFeeUsd,
              entrySlippageUsd: notionalUsd * (costs.slippageBps / 10_000),
              entrySpreadUsd: notionalUsd * (costs.spreadBps / 2 / 10_000),
              stopLossPrice:
                side === 'LONG'
                  ? entryPrice * (1 - costs.stopLossPct / 100)
                  : entryPrice * (1 + costs.stopLossPct / 100),
              takeProfitPrice:
                side === 'LONG'
                  ? entryPrice * (1 + costs.takeProfitPct / 100)
                  : entryPrice * (1 - costs.takeProfitPct / 100),
              regime: classifyRegime(candles, t - 1),
            };
          }
        }
      }
    }

    // 3) Force close on final bar of split
    if (open && t === endIdx - 1) {
      closeOpen(t, bar.close, 'END_OF_SPLIT');
    }

    const unreal = open
      ? open.side === 'LONG'
        ? (bar.close - open.entryPrice) * open.quantity
        : (open.entryPrice - bar.close) * open.quantity
      : 0;
    const eq = Math.max(1, cash + unreal);
    if (eq > peak) peak = eq;
    const ddPct = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    if (prevEq > 0) barReturns.push((eq - prevEq) / prevEq);
    prevEq = eq;

    equityCurve.push({
      time: bar.closeTime,
      equityUsd: Number(eq.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(3)),
    });
  }

  const wins = trades.filter((tr) => tr.netPnlUsd > 0);
  const losses = trades.filter((tr) => tr.netPnlUsd <= 0);
  const grossWin = wins.reduce((s, tr) => s + tr.netPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, tr) => s + tr.netPnlUsd, 0));
  const netPnlUsd = trades.reduce((s, tr) => s + tr.netPnlUsd, 0);
  const grossPnlUsd = trades.reduce((s, tr) => s + tr.grossPnlUsd, 0);
  const feesUsd = trades.reduce((s, tr) => s + tr.feesUsd, 0);
  const slippageUsd = trades.reduce((s, tr) => s + tr.slippageUsd, 0);
  const spreadUsd = trades.reduce((s, tr) => s + tr.spreadUsd, 0);
  const fundingUsd = trades.reduce((s, tr) => s + tr.fundingUsd, 0);
  const totalCostsUsd = trades.reduce((s, tr) => s + tr.totalCostsUsd, 0);

  const retStd = stdPop(barReturns);
  const ddDev = downsideDev(barReturns);
  const retMean = mean(barReturns);
  const sharpe = retStd > 1e-12 ? (retMean / retStd) * Math.sqrt(bpy) : 0;
  const sortino = ddDev > 1e-12 ? (retMean / ddDev) * Math.sqrt(bpy) : 0;

  const monthlyMap = new Map<string, { netPnlUsd: number; trades: number }>();
  for (const tr of trades) {
    const m = new Date(tr.exitTime).toISOString().slice(0, 7);
    const cur = monthlyMap.get(m) ?? { netPnlUsd: 0, trades: 0 };
    cur.netPnlUsd += tr.netPnlUsd;
    cur.trades += 1;
    monthlyMap.set(m, cur);
  }
  const monthlyReturns = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      netPnlUsd: Number(v.netPnlUsd.toFixed(2)),
      returnPct: Number(((v.netPnlUsd / costs.startingCapitalUsd) * 100).toFixed(3)),
      trades: v.trades,
    }));

  const barCount = Math.max(1, endIdx - startIdx);
  return {
    trades,
    metrics: {
      split,
      bars: endIdx - startIdx,
      trades: trades.length,
      meanTradeReturnPct: trades.length > 0 ? Number(mean(trades.map((tr) => tr.netPnlPct)).toFixed(4)) : 0,
      volatilityPct: Number((retStd * Math.sqrt(bpy) * 100).toFixed(2)),
      grossPnlUsd: Number(grossPnlUsd.toFixed(2)),
      netPnlUsd: Number(netPnlUsd.toFixed(2)),
      netRoiPct: Number(((netPnlUsd / costs.startingCapitalUsd) * 100).toFixed(3)),
      netExpectancyUsd: trades.length > 0 ? Number((netPnlUsd / trades.length).toFixed(4)) : 0,
      sharpeRatio: Number(sharpe.toFixed(3)),
      sortinoRatio: Number(sortino.toFixed(3)),
      maxDrawdownPct: Number(maxDdPct.toFixed(2)),
      profitFactor: grossLoss > 1e-6 ? Number((grossWin / grossLoss).toFixed(3)) : null,
      winRatePct: trades.length > 0 ? Number(((wins.length / trades.length) * 100).toFixed(2)) : 0,
      avgWinUsd: wins.length > 0 ? Number((grossWin / wins.length).toFixed(2)) : null,
      avgLossUsd: losses.length > 0 ? Number((-grossLoss / losses.length).toFixed(2)) : null,
      totalCostsUsd: Number(totalCostsUsd.toFixed(2)),
      feesUsd: Number(feesUsd.toFixed(2)),
      slippageUsd: Number(slippageUsd.toFixed(2)),
      spreadUsd: Number(spreadUsd.toFixed(2)),
      fundingUsd: Number(fundingUsd.toFixed(2)),
      exposurePct: Number(((barsExposed / barCount) * 100).toFixed(2)),
      turnoverX: Number((totalTradedNotional / costs.startingCapitalUsd).toFixed(2)),
      partialFillCount,
      equityCurve: equityCurve.filter((_, i) => i % Math.max(1, Math.floor(equityCurve.length / 80)) === 0 || i === equityCurve.length - 1),
      monthlyReturns,
    },
  };
}

function aggregateSplits(
  split: SplitMetrics['split'],
  parts: SplitMetrics[],
  startingCapitalUsd: number
): SplitMetrics {
  if (parts.length === 0) {
    return {
      split,
      bars: 0,
      trades: 0,
      meanTradeReturnPct: 0,
      volatilityPct: 0,
      grossPnlUsd: 0,
      netPnlUsd: 0,
      netRoiPct: 0,
      netExpectancyUsd: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      maxDrawdownPct: 0,
      profitFactor: null,
      winRatePct: 0,
      avgWinUsd: null,
      avgLossUsd: null,
      totalCostsUsd: 0,
      feesUsd: 0,
      slippageUsd: 0,
      spreadUsd: 0,
      fundingUsd: 0,
      exposurePct: 0,
      turnoverX: 0,
      partialFillCount: 0,
      equityCurve: [],
      monthlyReturns: [],
    };
  }
  const trades = parts.reduce((s, p) => s + p.trades, 0);
  const netPnlUsd = parts.reduce((s, p) => s + p.netPnlUsd, 0);
  const grossPnlUsd = parts.reduce((s, p) => s + p.grossPnlUsd, 0);
  const feesUsd = parts.reduce((s, p) => s + p.feesUsd, 0);
  const slippageUsd = parts.reduce((s, p) => s + p.slippageUsd, 0);
  const spreadUsd = parts.reduce((s, p) => s + p.spreadUsd, 0);
  const fundingUsd = parts.reduce((s, p) => s + p.fundingUsd, 0);
  const totalCostsUsd = parts.reduce((s, p) => s + p.totalCostsUsd, 0);
  const weightedWin = trades > 0 ? parts.reduce((s, p) => s + p.winRatePct * p.trades, 0) / trades : 0;
  const maxDd = Math.max(...parts.map((p) => p.maxDrawdownPct));
  const avgSharpe = mean(parts.map((p) => p.sharpeRatio));
  const avgSortino = mean(parts.map((p) => p.sortinoRatio));
  const pfVals = parts.map((p) => p.profitFactor).filter((v): v is number => v !== null);

  const monthMap = new Map<string, { netPnlUsd: number; trades: number }>();
  for (const p of parts) {
    for (const m of p.monthlyReturns) {
      const cur = monthMap.get(m.month) ?? { netPnlUsd: 0, trades: 0 };
      cur.netPnlUsd += m.netPnlUsd;
      cur.trades += m.trades;
      monthMap.set(m.month, cur);
    }
  }
  const totalCap = startingCapitalUsd * parts.length;
  return {
    split,
    bars: parts.reduce((s, p) => s + p.bars, 0),
    trades,
    meanTradeReturnPct: trades > 0 ? Number((parts.reduce((s, p) => s + p.meanTradeReturnPct * p.trades, 0) / trades).toFixed(4)) : 0,
    volatilityPct: Number(mean(parts.map((p) => p.volatilityPct)).toFixed(2)),
    grossPnlUsd: Number(grossPnlUsd.toFixed(2)),
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    netRoiPct: Number(((netPnlUsd / totalCap) * 100).toFixed(3)),
    netExpectancyUsd: trades > 0 ? Number((netPnlUsd / trades).toFixed(4)) : 0,
    sharpeRatio: Number(avgSharpe.toFixed(3)),
    sortinoRatio: Number(avgSortino.toFixed(3)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    profitFactor: pfVals.length > 0 ? Number(mean(pfVals).toFixed(3)) : null,
    winRatePct: Number(weightedWin.toFixed(2)),
    avgWinUsd: parts.some((p) => p.avgWinUsd !== null)
      ? Number(mean(parts.map((p) => p.avgWinUsd).filter((v): v is number => v !== null)).toFixed(2))
      : null,
    avgLossUsd: parts.some((p) => p.avgLossUsd !== null)
      ? Number(mean(parts.map((p) => p.avgLossUsd).filter((v): v is number => v !== null)).toFixed(2))
      : null,
    totalCostsUsd: Number(totalCostsUsd.toFixed(2)),
    feesUsd: Number(feesUsd.toFixed(2)),
    slippageUsd: Number(slippageUsd.toFixed(2)),
    spreadUsd: Number(spreadUsd.toFixed(2)),
    fundingUsd: Number(fundingUsd.toFixed(2)),
    exposurePct: Number(mean(parts.map((p) => p.exposurePct)).toFixed(2)),
    turnoverX: Number(mean(parts.map((p) => p.turnoverX)).toFixed(2)),
    partialFillCount: parts.reduce((s, p) => s + p.partialFillCount, 0),
    equityCurve: parts[0].equityCurve,
    monthlyReturns: Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({
        month,
        netPnlUsd: Number(v.netPnlUsd.toFixed(2)),
        returnPct: Number(((v.netPnlUsd / totalCap) * 100).toFixed(3)),
        trades: v.trades,
      })),
  };
}

/**
 * Transparent Strategy Ranking Score (never ranks by gross ROI alone).
 */
export function computeRankScore(rec: {
  combinedOos: DiscoveredStrategyRecord['combinedOos'];
  validationChecks: DiscoveredStrategyRecord['validationChecks'];
  validationStatus: ValidationStatus;
}): number {
  if (rec.validationStatus === 'INSUFFICIENT_DATA') return -100;
  const expTerm = Math.max(-50, Math.min(50, rec.combinedOos.netExpectancyUsd * 0.4));
  const sharpeTerm = Math.max(-20, Math.min(30, rec.combinedOos.sharpeRatio * 8));
  const sortinoTerm = Math.max(-10, Math.min(15, rec.combinedOos.sortinoRatio * 3));
  const ddPenalty = rec.combinedOos.maxDrawdownPct * 1.4;
  const sampleBonus = Math.min(10, rec.combinedOos.trades / 10);
  const stabilityBonus = (rec.validationChecks.walkForwardConsistencyPct / 100) * 12;
  const symBonus = rec.validationChecks.symbolStabilityScore * 10;
  const ciBonus =
    rec.validationChecks.bootstrapSharpeCiLower !== null
      ? Math.max(-10, Math.min(10, rec.validationChecks.bootstrapSharpeCiLower * 5))
      : -5;
  const fdrPenalty = rec.validationChecks.bhAdjustedQValue * 25;
  const costPenalty = Math.min(15, rec.combinedOos.turnoverX * 0.4);
  return Number(
    (expTerm + sharpeTerm + sortinoTerm - ddPenalty + sampleBonus + stabilityBonus + symBonus + ciBonus - fdrPenalty - costPenalty).toFixed(3)
  );
}

// ---------------------------------------------------------------------------
// Discovery Engine Store
// ---------------------------------------------------------------------------
export class VibeDiscoveryStore {
  private state: DiscoveryPersistedState;
  private running = false;

  constructor() {
    this.state = this.load();
  }

  private load(): DiscoveryPersistedState {
    const empty: DiscoveryPersistedState = {
      version: 1,
      updatedAt: new Date().toISOString(),
      catalogCoverage: {
        totalIndexed: 478,
        executableCount: COMPUTABLE_ALPHAS.length,
        missingInputCount: 0,
        crossSectionalCount: 0,
        notPortedCount: 0,
        byZoo: {},
      },
      strategies: [],
      runs: [],
      datasets: [],
      costModel: { ...DEFAULT_DISCOVERY_COSTS },
    };
    try {
      if (!fs.existsSync(DISCOVERY_STATE_FILE)) return empty;
      const raw = JSON.parse(fs.readFileSync(DISCOVERY_STATE_FILE, 'utf8')) as Partial<DiscoveryPersistedState>;
      return {
        ...empty,
        ...raw,
        strategies: Array.isArray(raw.strategies) ? raw.strategies : [],
        runs: Array.isArray(raw.runs) ? raw.runs : [],
        datasets: Array.isArray(raw.datasets) ? raw.datasets : [],
        costModel: { ...DEFAULT_DISCOVERY_COSTS, ...(raw.costModel ?? {}) },
      };
    } catch {
      return empty;
    }
  }

  private save(): void {
    this.state.updatedAt = new Date().toISOString();
    try {
      writeJsonAtomic(DISCOVERY_STATE_FILE, this.state);
    } catch {
      // ignore disk write issues cleanly
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getState(): DiscoveryPersistedState {
    return this.state;
  }

  public getStrategyById(id: string): DiscoveredStrategyRecord | undefined {
    return this.state.strategies.find((s) => s.id === id);
  }

  public async buildCatalogCoverage(): Promise<{
    summary: DiscoveryPersistedState['catalogCoverage'];
    entries: FactorCatalogEntry[];
  }> {
    const all = await listVibeAlphas({ limit: 500, offset: 0 });
    const execSet = new Set(COMPUTABLE_ALPHAS.map((a) => a.id));
    const entries: FactorCatalogEntry[] = [];
    const byZoo: DiscoveryPersistedState['catalogCoverage']['byZoo'] = {};
    let executableCount = 0;
    let missingInputCount = 0;
    let crossSectionalCount = 0;
    let notPortedCount = 0;

    for (const meta of all.alphas as VibeAlphaMeta[]) {
      if (!byZoo[meta.zoo]) {
        byZoo[meta.zoo] = { indexed: 0, executable: 0, missingInput: 0, crossSectional: 0, notPorted: 0 };
      }
      byZoo[meta.zoo].indexed++;
      let status: FactorExecutionStatus;
      let reason: string;
      const needsExtra =
        meta.zoo === 'fundamental' ||
        meta.extrasRequired.length > 0 ||
        meta.requiresSector ||
        meta.columnsRequired.some((c) => !['open', 'high', 'low', 'close', 'volume'].includes(c.toLowerCase()));

      if (execSet.has(meta.id)) {
        status = 'EXECUTABLE';
        reason = 'Faithfully ported OHLCV single-asset formula verified in pure TypeScript.';
        executableCount++;
        byZoo[meta.zoo].executable++;
      } else if (needsExtra) {
        status = 'MISSING_INPUT_DATA';
        reason = `Requires unavailable inputs (${[...meta.extrasRequired, ...(meta.requiresSector ? ['sector'] : []), ...meta.columnsRequired.filter((c) => !['open', 'high', 'low', 'close', 'volume'].includes(c.toLowerCase()))].join(', ') || 'fundamental statements'}).`;
        missingInputCount++;
        byZoo[meta.zoo].missingInput++;
      } else if (meta.formulaLatex.includes('rank(') || meta.summary.toLowerCase().includes('cross-sectional')) {
        status = 'UNSUPPORTED_CROSS_SECTIONAL';
        reason = 'Requires cross-sectional multi-asset equity panel (not available in single-asset crypto OHLCV).';
        crossSectionalCount++;
        byZoo[meta.zoo].crossSectional++;
      } else {
        status = 'NOT_PORTED';
        reason = 'Indexed from upstream repository; not yet ported to pure-TS causal engine.';
        notPortedCount++;
        byZoo[meta.zoo].notPorted++;
      }

      entries.push({
        id: meta.id,
        zoo: meta.zoo,
        nickname: meta.nickname,
        formula: meta.formulaLatex || meta.summary,
        requiredInputs: meta.columnsRequired,
        extrasRequired: meta.extrasRequired,
        executionStatus: status,
        reason,
      });
    }

    const summary = {
      totalIndexed: all.total,
      executableCount,
      missingInputCount,
      crossSectionalCount,
      notPortedCount,
      byZoo,
    };
    this.state.catalogCoverage = summary;
    this.save();
    return { summary, entries };
  }

  public evaluateFactorAcrossSymbols(params: {
    spec: ComputableAlphaSpec;
    datasetsBySymbol: Record<string, { candles: OhlcvCandle[]; meta: HistoricalDatasetMeta }>;
    timeframe: MarketInterval;
    costs: DiscoveryCostConfig;
  }): DiscoveredStrategyRecord {
    const { spec, datasetsBySymbol, timeframe, costs } = params;
    const symbols = Object.keys(datasetsBySymbol);
    const trainParts: SplitMetrics[] = [];
    const valParts: SplitMetrics[] = [];
    const testParts: SplitMetrics[] = [];
    const oosTrades: DiscoveryTrade[] = [];
    const symbolBreakdown: DiscoveredStrategyRecord['symbolBreakdown'] = [];
    const icVals: number[] = [];
    const blockIcs: number[] = [];
    let totalBars = 0;
    let coverageSum = 0;
    let wfProfitable = 0;
    let wfTotal = 0;

    // Step 1: Determine causal polarity strictly on TRAIN split pooled IC (zero leakage!)
    const trainPolarityPairs: { z: number[]; fwd: number[] } = { z: [], fwd: [] };
    const precomputed: Record<string, { candles: OhlcvCandle[]; z: Array<number | null>; bounds: ChronologicalSplitBounds; meta: HistoricalDatasetMeta }> = {};

    for (const sym of symbols) {
      const { candles, meta } = datasetsBySymbol[sym];
      const raw = computeAlphaSeries(spec.id, candles);
      const z = causalZScores(raw, costs.zWindow);
      const bounds = computeSplitBounds(candles.length, costs.embargoBars);
      precomputed[sym] = { candles, z, bounds, meta };
      totalBars += candles.length;
      coverageSum += meta.coveragePct;

      for (let i = bounds.trainStart; i + 5 < bounds.trainEnd; i++) {
        const zv = z[i];
        if (zv !== null && Number.isFinite(zv) && candles[i].close > 0) {
          trainPolarityPairs.z.push(zv);
          trainPolarityPairs.fwd.push((candles[i + 5].close - candles[i].close) / candles[i].close);
        }
      }
    }

    const trainIc = spearman(trainPolarityPairs.z, trainPolarityPairs.fwd);
    const polarity: 1 | -1 = trainIc !== null && trainIc < 0 ? -1 : 1;

    // Step 2: Simulate TRAIN, VALIDATION (OOS), and untouched FINAL_TEST per symbol
    const valTestEquityPoints: Array<{ time: number; equityUsd: number; drawdownPct: number; split: 'VALIDATION' | 'FINAL_TEST' }> = [];

    for (const sym of symbols) {
      const { candles, z, bounds, meta } = precomputed[sym];
      const tr = simulateSplit({
        split: 'TRAIN',
        symbol: sym,
        interval: timeframe,
        candles,
        zScores: z,
        polarity,
        startIdx: bounds.trainStart,
        endIdx: bounds.trainEnd,
        costs,
      });
      const va = simulateSplit({
        split: 'VALIDATION',
        symbol: sym,
        interval: timeframe,
        candles,
        zScores: z,
        polarity,
        startIdx: bounds.valStart,
        endIdx: bounds.valEnd,
        costs,
      });
      const te = simulateSplit({
        split: 'FINAL_TEST',
        symbol: sym,
        interval: timeframe,
        candles,
        zScores: z,
        polarity,
        startIdx: bounds.testStart,
        endIdx: bounds.testEnd,
        costs,
      });

      trainParts.push(tr.metrics);
      valParts.push(va.metrics);
      testParts.push(te.metrics);
      const symOosTrades = [...va.trades, ...te.trades];
      oosTrades.push(...symOosTrades);

      // OOS Spearman IC & block IC stability
      const oosZ: number[] = [];
      const oosFwd: number[] = [];
      for (let i = bounds.valStart; i + 5 < bounds.testEnd; i++) {
        if (i >= bounds.valEnd && i < bounds.testStart) continue; // respect embargo
        const zv = z[i];
        if (zv !== null && Number.isFinite(zv) && candles[i].close > 0) {
          oosZ.push(zv * polarity);
          oosFwd.push((candles[i + 5].close - candles[i].close) / candles[i].close);
        }
      }
      const symIc = spearman(oosZ, oosFwd);
      if (symIc !== null) icVals.push(symIc);
      const bSize = Math.max(25, Math.floor(oosZ.length / 4));
      for (let b = 0; b + bSize <= oosZ.length; b += bSize) {
        const bic = spearman(oosZ.slice(b, b + bSize), oosFwd.slice(b, b + bSize));
        if (bic !== null) blockIcs.push(bic);
      }

      // Walk-forward consistency across 4 sequential OOS windows
      const oosLen = bounds.valEnd - bounds.valStart;
      if (oosLen >= 40) {
        const wSize = Math.floor(oosLen / 4);
        for (let w = 0; w < 4; w++) {
          const ws = bounds.valStart + w * wSize;
          const we = w < 3 ? ws + wSize : bounds.valEnd;
          const wr = simulateSplit({
            split: 'VALIDATION',
            symbol: sym,
            interval: timeframe,
            candles,
            zScores: z,
            polarity,
            startIdx: ws,
            endIdx: we,
            costs,
          });
          if (wr.metrics.trades > 0) {
            wfTotal++;
            if (wr.metrics.netPnlUsd > 0) wfProfitable++;
          }
        }
      }

      const symNet = symOosTrades.reduce((s, t) => s + t.netPnlUsd, 0);
      const symWins = symOosTrades.filter((t) => t.netPnlUsd > 0).length;
      symbolBreakdown.push({
        symbol: sym,
        trades: symOosTrades.length,
        netPnlUsd: Number(symNet.toFixed(2)),
        netExpectancyUsd: symOosTrades.length > 0 ? Number((symNet / symOosTrades.length).toFixed(4)) : 0,
        winRatePct: symOosTrades.length > 0 ? Number(((symWins / symOosTrades.length) * 100).toFixed(2)) : 0,
        maxDrawdownPct: Number(Math.max(va.metrics.maxDrawdownPct, te.metrics.maxDrawdownPct).toFixed(2)),
        sharpeRatio: Number(mean([va.metrics.sharpeRatio, te.metrics.sharpeRatio]).toFixed(3)),
        dataCoveragePct: meta.coveragePct,
      });

      if (valTestEquityPoints.length === 0) {
        for (const p of va.metrics.equityCurve) valTestEquityPoints.push({ ...p, split: 'VALIDATION' });
        for (const p of te.metrics.equityCurve) valTestEquityPoints.push({ ...p, split: 'FINAL_TEST' });
      }
    }

    const train = aggregateSplits('TRAIN', trainParts, costs.startingCapitalUsd);
    const validation = aggregateSplits('VALIDATION', valParts, costs.startingCapitalUsd);
    const finalTest = aggregateSplits('FINAL_TEST', testParts, costs.startingCapitalUsd);

    const oosNet = oosTrades.reduce((s, t) => s + t.netPnlUsd, 0);
    const oosWins = oosTrades.filter((t) => t.netPnlUsd > 0);
    const oosLosses = oosTrades.filter((t) => t.netPnlUsd <= 0);
    const oosGrossWin = oosWins.reduce((s, t) => s + t.netPnlUsd, 0);
    const oosGrossLoss = Math.abs(oosLosses.reduce((s, t) => s + t.netPnlUsd, 0));
    const oosCosts = oosTrades.reduce((s, t) => s + t.totalCostsUsd, 0);
    const combinedOos = {
      trades: oosTrades.length,
      netPnlUsd: Number(oosNet.toFixed(2)),
      netRoiPct: Number(((oosNet / (costs.startingCapitalUsd * Math.max(1, symbols.length))) * 100).toFixed(3)),
      netExpectancyUsd: oosTrades.length > 0 ? Number((oosNet / oosTrades.length).toFixed(4)) : 0,
      sharpeRatio: Number(mean([validation.sharpeRatio, finalTest.sharpeRatio]).toFixed(3)),
      sortinoRatio: Number(mean([validation.sortinoRatio, finalTest.sortinoRatio]).toFixed(3)),
      maxDrawdownPct: Number(Math.max(validation.maxDrawdownPct, finalTest.maxDrawdownPct).toFixed(2)),
      winRatePct: oosTrades.length > 0 ? Number(((oosWins.length / oosTrades.length) * 100).toFixed(2)) : 0,
      profitFactor: oosGrossLoss > 1e-6 ? Number((oosGrossWin / oosGrossLoss).toFixed(3)) : null,
      totalCostsUsd: Number(oosCosts.toFixed(2)),
      turnoverX: Number(mean([validation.turnoverX, finalTest.turnoverX]).toFixed(2)),
    };

    // Bootstrap Sharpe CI & Monte Carlo permutation on pooled OOS trade sequence
    const sortedOosTrades = oosTrades.slice().sort((a, b) => a.exitTime - b.exitTime);
    const eqSeq: number[] = [];
    let runEq = costs.startingCapitalUsd;
    for (const tr of sortedOosTrades) {
      runEq += tr.netPnlUsd;
      if (runEq > 0) eqSeq.push(runEq);
    }
    const bpy = barsPerYearForInterval(timeframe);
    const boot = bootstrapSharpeCi(eqSeq, costs.startingCapitalUsd, 300, 0.95, Math.min(bpy, 365 * 4), 42);
    const mc = monteCarloTest(
      sortedOosTrades.map((t) => t.netPnlUsd),
      costs.startingCapitalUsd,
      250,
      42,
      Math.min(bpy, 365 * 4)
    );

    // One-sided t-stat raw p-value approximation for mean trade net P&L > 0
    let rawPValue = 1.0;
    if (sortedOosTrades.length >= 5) {
      const pnls = sortedOosTrades.map((t) => t.netPnlUsd);
      const m = mean(pnls);
      const sd = stdPop(pnls);
      if (sd > 1e-9) {
        const zStat = m / (sd / Math.sqrt(pnls.length));
        // complementary normal CDF approximation
        rawPValue = Number(Math.max(0.0001, Math.min(1, 0.5 * erfc(zStat / Math.SQRT2))).toFixed(6));
      }
    }

    const posSymbols = symbolBreakdown.filter((s) => s.trades >= 3 && s.netPnlUsd > 0).length;
    const avgCoverage = symbols.length > 0 ? Number((coverageSum / symbols.length).toFixed(2)) : 0;
    const icMean = icVals.length > 0 ? Number(mean(icVals).toFixed(4)) : null;
    const icStd = stdPop(blockIcs);
    const icStability = blockIcs.length >= 2 && icStd > 1e-6 ? Number((mean(blockIcs) / icStd).toFixed(3)) : null;

    // Regime breakdown
    const regMap = new Map<DiscoveryTrade['regime'], DiscoveryTrade[]>();
    for (const tr of sortedOosTrades) {
      const arr = regMap.get(tr.regime) ?? [];
      arr.push(tr);
      regMap.set(tr.regime, arr);
    }
    const regimeBreakdown = Array.from(regMap.entries()).map(([regime, list]) => {
      const net = list.reduce((s, t) => s + t.netPnlUsd, 0);
      const w = list.filter((t) => t.netPnlUsd > 0).length;
      return {
        regime,
        trades: list.length,
        netPnlUsd: Number(net.toFixed(2)),
        winRatePct: Number(((w / list.length) * 100).toFixed(2)),
        netExpectancyUsd: Number((net / list.length).toFixed(4)),
      };
    });

    const monthlyMap = new Map<string, { netPnlUsd: number; trades: number }>();
    for (const tr of sortedOosTrades) {
      const mo = new Date(tr.exitTime).toISOString().slice(0, 7);
      const cur = monthlyMap.get(mo) ?? { netPnlUsd: 0, trades: 0 };
      cur.netPnlUsd += tr.netPnlUsd;
      cur.trades += 1;
      monthlyMap.set(mo, cur);
    }

    const existing = this.state.strategies.find((s) => s.alphaId === spec.id && s.timeframe === timeframe);

    return {
      id: existing?.id ?? `disc_${spec.id}_${timeframe}`,
      alphaId: spec.id,
      nickname: spec.nickname,
      sourceLibrary: spec.zoo,
      formula: spec.formula,
      requiredInputs: ['open', 'high', 'low', 'close', 'volume'],
      symbols,
      timeframe,
      polarity,
      lifecycle: existing?.userApprovedForPaper ? existing.lifecycle : 'VALIDATING',
      validationStatus: 'INSUFFICIENT_DATA', // finalized after BH-FDR across full batch
      rejectionReasons: [],
      rankScore: 0,
      rank: null,
      sampleBars: totalBars,
      dataCoveragePct: avgCoverage,
      informationCoefficient: icMean,
      icStability,
      train,
      validation,
      finalTest,
      combinedOos,
      validationChecks: {
        embargoBars: costs.embargoBars,
        rawPValue,
        bhAdjustedQValue: rawPValue,
        bootstrapSharpeCiLower: boot.ok ? boot.ciLower : null,
        bootstrapSharpeCiUpper: boot.ok ? boot.ciUpper : null,
        bootstrapProbPositive: boot.ok ? boot.probPositive : null,
        monteCarloPValueSharpe: mc.ok ? mc.pValueSharpe : null,
        walkForwardProfitableWindows: wfProfitable,
        walkForwardTotalWindows: wfTotal,
        walkForwardConsistencyPct: wfTotal > 0 ? Number(((wfProfitable / wfTotal) * 100).toFixed(1)) : 0,
        symbolStabilityScore: symbols.length > 0 ? Number((posSymbols / symbols.length).toFixed(2)) : 0,
      },
      symbolBreakdown,
      regimeBreakdown,
      oosTrades: sortedOosTrades.slice(-60),
      equityCurve: valTestEquityPoints,
      monthlyPerformance: Array.from(monthlyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, v]) => ({
          month,
          netPnlUsd: Number(v.netPnlUsd.toFixed(2)),
          returnPct: Number(((v.netPnlUsd / costs.startingCapitalUsd) * 100).toFixed(3)),
          trades: v.trades,
        })),
      userApprovedForPaper: existing?.userApprovedForPaper ?? false,
      approvedAt: existing?.approvedAt ?? null,
      allocationPct: existing?.allocationPct ?? 10,
      evaluatedAt: new Date().toISOString(),
      costModel: { ...costs },
    };
  }

  public async runDiscovery(opts?: {
    symbols?: string[];
    timeframe?: MarketInterval;
    targetBars?: number;
    alphaIds?: string[];
    zoos?: Array<'alpha101' | 'gtja191' | 'qlib158' | 'academic'>;
    trigger?: 'manual' | 'scheduler';
    forceRefreshData?: boolean;
  }): Promise<DiscoveryRunRecord> {
    if (this.running) {
      throw new Error('An alpha discovery run is already in progress.');
    }
    this.running = true;
    const startedAt = Date.now();
    const runId = `drun_${crypto.randomUUID().slice(0, 8)}`;
    const symbols = opts?.symbols?.length ? opts.symbols : ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'];
    const timeframe: MarketInterval = opts?.timeframe ?? '1h';
    const targetBars = Math.max(300, Math.min(2000, opts?.targetBars ?? 1000));
    const costs = this.state.costModel;

    try {
      await this.buildCatalogCoverage();
      const datasetsBySymbol: Record<string, { candles: OhlcvCandle[]; meta: HistoricalDatasetMeta }> = {};
      const dataSources: Record<string, string> = {};
      const metas: HistoricalDatasetMeta[] = [];

      for (const sym of symbols) {
        const ds = await loadHistoricalDataset(sym, timeframe, {
          targetBars,
          forceRefresh: opts?.forceRefreshData,
        });
        datasetsBySymbol[sym] = ds;
        dataSources[sym] = ds.meta.source;
        metas.push(ds.meta);
      }

      // Merge dataset metadata
      const dsMap = new Map(this.state.datasets.map((d) => [`${d.symbol}:${d.interval}`, d]));
      for (const m of metas) dsMap.set(`${m.symbol}:${m.interval}`, m);
      this.state.datasets = Array.from(dsMap.values());

      let specs = COMPUTABLE_ALPHAS;
      if (opts?.zoos?.length) specs = specs.filter((s) => opts.zoos!.includes(s.zoo));
      if (opts?.alphaIds?.length) specs = specs.filter((s) => opts.alphaIds!.includes(s.id));

      const evaluated: DiscoveredStrategyRecord[] = [];
      for (const spec of specs) {
        evaluated.push(
          this.evaluateFactorAcrossSymbols({ spec, datasetsBySymbol, timeframe, costs })
        );
      }

      // Multiple-testing correction: Benjamini-Hochberg FDR across entire batch
      const adjQ = benjaminiHochbergAdjust(evaluated.map((e) => e.validationChecks.rawPValue));
      let passedCount = 0;
      let rejectedCount = 0;
      let insufficientDataCount = 0;

      for (let i = 0; i < evaluated.length; i++) {
        const rec = evaluated[i];
        rec.validationChecks.bhAdjustedQValue = adjQ[i];
        const reasons: string[] = [];

        if (rec.combinedOos.trades < 20 || rec.dataCoveragePct < 90 || rec.sampleBars < 250 * symbols.length * 0.6) {
          if (rec.combinedOos.trades < 20) reasons.push(`Insufficient OOS trades (${rec.combinedOos.trades} < 20).`);
          if (rec.dataCoveragePct < 90) reasons.push(`Data coverage below 90% (${rec.dataCoveragePct}%).`);
          rec.validationStatus = 'INSUFFICIENT_DATA';
          insufficientDataCount++;
        } else {
          if (rec.combinedOos.netExpectancyUsd <= 0) reasons.push(`Negative OOS net expectancy ($${rec.combinedOos.netExpectancyUsd.toFixed(2)}).`);
          if (rec.finalTest.netExpectancyUsd <= 0) reasons.push(`Negative untouched Final Test expectancy ($${rec.finalTest.netExpectancyUsd.toFixed(2)}).`);
          if (rec.combinedOos.sharpeRatio < 0.5) reasons.push(`OOS Sharpe below 0.50 (${rec.combinedOos.sharpeRatio.toFixed(2)}).`);
          if (rec.combinedOos.maxDrawdownPct > 20) reasons.push(`OOS max drawdown exceeds 20% (${rec.combinedOos.maxDrawdownPct.toFixed(1)}%).`);
          if (rec.validationChecks.bootstrapSharpeCiLower === null || rec.validationChecks.bootstrapSharpeCiLower <= 0) {
            reasons.push(`Bootstrap 95% Sharpe CI lower bound <= 0 (${rec.validationChecks.bootstrapSharpeCiLower ?? 'n/a'}).`);
          }
          if (rec.validationChecks.bhAdjustedQValue >= 0.1) {
            reasons.push(`Fails BH-FDR multiple-testing gate (q=${rec.validationChecks.bhAdjustedQValue.toFixed(3)} >= 0.10).`);
          }
          if (rec.validationChecks.walkForwardConsistencyPct < 50) {
            reasons.push(`Walk-forward consistency below 50% (${rec.validationChecks.walkForwardConsistencyPct.toFixed(0)}%).`);
          }

          if (reasons.length === 0) {
            rec.validationStatus = 'PASSED';
            passedCount++;
          } else {
            rec.validationStatus = 'REJECTED';
            rejectedCount++;
          }
        }
        rec.rejectionReasons = reasons;
        rec.rankScore = computeRankScore(rec);
        if (!rec.userApprovedForPaper) {
          rec.lifecycle =
            rec.validationStatus === 'PASSED'
              ? 'PAPER_CANDIDATE'
              : rec.validationStatus === 'INSUFFICIENT_DATA'
                ? 'RESEARCHING'
                : 'REJECTED';
        }
      }

      // Rank and merge into state (preserving other timeframes and approved strategies)
      const keepOthers = this.state.strategies.filter((s) => s.timeframe !== timeframe || !specs.some((sp) => sp.id === s.alphaId));
      const merged = [...evaluated, ...keepOthers].sort((a, b) => b.rankScore - a.rankScore);
      merged.forEach((s, idx) => {
        s.rank = idx + 1;
      });
      this.state.strategies = merged;

      const runRec: DiscoveryRunRecord = {
        id: runId,
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        trigger: opts?.trigger ?? 'manual',
        symbols,
        timeframes: [timeframe],
        factorsRequested: specs.length,
        factorsEvaluated: evaluated.length,
        passedCount,
        rejectedCount,
        insufficientDataCount,
        dataSources,
        error: null,
      };
      this.state.runs = [runRec, ...this.state.runs].slice(0, 40);
      this.save();
      return runRec;
    } catch (err) {
      const runRec: DiscoveryRunRecord = {
        id: runId,
        startedAt: new Date(startedAt).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        trigger: opts?.trigger ?? 'manual',
        symbols,
        timeframes: [timeframe],
        factorsRequested: 0,
        factorsEvaluated: 0,
        passedCount: 0,
        rejectedCount: 0,
        insufficientDataCount: 0,
        dataSources: {},
        error: err instanceof Error ? err.message : String(err),
      };
      this.state.runs = [runRec, ...this.state.runs].slice(0, 40);
      this.save();
      throw err;
    } finally {
      this.running = false;
    }
  }

  public setLifecycle(
    strategyId: string,
    target: LifecycleState,
    opts?: { userApproved?: boolean; allocationPct?: number }
  ): DiscoveredStrategyRecord {
    const rec = this.state.strategies.find((s) => s.id === strategyId);
    if (!rec) throw new Error(`Discovered strategy '${strategyId}' not found.`);

    if (target === 'PAPER_ACTIVE') {
      if (rec.validationStatus !== 'PASSED' && rec.lifecycle !== 'PAPER_CANDIDATE' && rec.lifecycle !== 'PAUSED') {
        throw new Error('Only validated PAPER_CANDIDATE strategies can be activated for PAPER trading.');
      }
      if (!opts?.userApproved && !rec.userApprovedForPaper) {
        throw new Error('Explicit user approval is required before enabling a strategy for PAPER execution.');
      }
      rec.userApprovedForPaper = true;
      rec.approvedAt = new Date().toISOString();
    }
    if (opts?.allocationPct !== undefined) {
      rec.allocationPct = Math.max(1, Math.min(50, Number(opts.allocationPct) || 10));
    }
    rec.lifecycle = target;
    this.save();
    return rec;
  }
}

// Complementary error function approximation (Abramowitz & Stegun 7.1.26)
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
