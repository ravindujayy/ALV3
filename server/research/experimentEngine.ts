import {
  buildBtcContextMap,
  buildCryptoIndicatorFrame,
  computeRiskBasedPositionUsd,
  computeTradeStats,
  type CryptoIndicatorFrame,
  type MarketRegime8,
} from '../ai/cryptoContext.ts';
import { runMonteCarloRisk, type MonteCarloRiskReport } from '../ai/monteCarloRisk.ts';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';

export interface CandidateSignal {
  setupId: string;
  side: 'LONG' | 'SHORT';
  regime: MarketRegime8;
  stopLossPct: number;
  takeProfitPct: number;
  partialTpPct?: number;
  entryReason: string;
  invalidation: string;
}

export interface ExperimentRiskConfig {
  riskPerTradePct: number;
  dailyLossLimitPct: number;
  maxDrawdownPct: number;
  maxLeverage: number;
  maxPositionPct: number;
  volatilityScaledSizing: boolean;
  maxConsecutiveLossesPause: number;
  cooldownBarsAfterLoss: number;
  partialExitEnabled: boolean;
  trailingStopEnabled: boolean;
  atrTrailMult: number;
  maxHoldBars: number;
  allowLong: boolean;
  allowShort: boolean;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  fundingRateBpsPer8h: number;
}

export const DEFAULT_EXPERIMENT_RISK: ExperimentRiskConfig = {
  riskPerTradePct: 0.5,
  dailyLossLimitPct: 2.0,
  maxDrawdownPct: 12.0,
  maxLeverage: 1.0,
  maxPositionPct: 35,
  volatilityScaledSizing: false,
  maxConsecutiveLossesPause: 0,
  cooldownBarsAfterLoss: 0,
  partialExitEnabled: true,
  trailingStopEnabled: true,
  atrTrailMult: 2.0,
  maxHoldBars: 60,
  allowLong: true,
  allowShort: true,
  takerFeeBps: 6,
  slippageBps: 4,
  spreadBps: 2,
  fundingRateBpsPer8h: 0,
};

export type SignalEvaluator = (
  candles: OhlcvCandle[],
  frame: CryptoIndicatorFrame,
  i: number,
  btcBias: 'BULL' | 'BEAR' | 'NEUTRAL'
) => CandidateSignal | null;

export interface StrategyCandidateDef {
  id: string;
  engine: 'vibe' | 'grok';
  name: string;
  version: string;
  isBaseline: boolean;
  summary: string;
  defaultRisk?: Partial<ExperimentRiskConfig>;
  evaluate: SignalEvaluator;
}

export interface ExperimentTrade {
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  setupId: string;
  regime: MarketRegime8;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  partialTaken: boolean;
  grossPnlUsd: number;
  feesAndSlippageUsd: number;
  fundingCostUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_STOP' | 'MAX_HOLD' | 'END_OF_SPLIT';
  barsHeld: number;
}

export interface ExperimentSplitStats extends ReturnType<typeof computeTradeStats> {
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  bars: number;
  startIso: string;
  endIso: string;
  grossPnlUsd: number;
  fundingCostUsd: number;
  costDragPctOfGross: number | null;
}

export interface DirectionStats {
  trades: number;
  winRatePct: number;
  grossPnlUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  expectancyUsd: number;
  profitFactor: number | null;
}

export interface ExperimentResult {
  id: string;
  engine: 'vibe' | 'grok';
  strategyId: string;
  strategyName: string;
  version: string;
  isBaseline: boolean;
  symbol: string;
  interval: MarketInterval;
  candleCount: number;
  startingCapitalUsd: number;
  roundTripCostBps: number;
  fundingRateBpsPer8h: number;
  riskConfig: ExperimentRiskConfig;
  ranAt: string;
  splits: {
    train: ExperimentSplitStats;
    validation: ExperimentSplitStats;
    holdout: ExperimentSplitStats;
  };
  overall: ReturnType<typeof computeTradeStats> & {
    grossPnlUsd: number;
    fundingCostUsd: number;
    costDragPctOfGross: number | null;
  };
  byDirection: {
    long: DirectionStats;
    short: DirectionStats;
    holdoutLong: DirectionStats;
    holdoutShort: DirectionStats;
  };
  byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  bySetup: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  monthlyReturns: Array<{ month: string; trades: number; netPnlUsd: number; startingEquityUsd: number; endingEquityUsd: number; returnPct: number }>;
  walkForward: Array<{
    window: number;
    startIso: string;
    endIso: string;
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    profitFactor: number | null;
    maxDrawdownPct: number;
  }>;
  baselines: {
    buyAndHoldReturnPct: number;
    holdoutBuyAndHoldReturnPct: number;
    emaCrossNetPnlUsd: number;
    emaCrossHoldoutNetPnlUsd: number;
  };
  bootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  blockBootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number; split: string }>;
  trades: ExperimentTrade[];
  promotionEligible: boolean;
  promotionReason: string;
}

function barsTo8hFactor(interval: MarketInterval): number {
  switch (interval) {
    case '1m': return 1 / 480;
    case '3m': return 1 / 160;
    case '5m': return 1 / 96;
    case '15m': return 1 / 32;
    case '1h': return 1 / 8;
    case '4h': return 0.5;
    case '1d': return 3;
    default: return 1 / 8;
  }
}

function calcDirection(trades: ExperimentTrade[]): DirectionStats {
  const wins = trades.filter((t) => t.netPnlUsd > 0);
  const losses = trades.filter((t) => t.netPnlUsd < 0);
  const gross = trades.reduce((s, t) => s + t.grossPnlUsd, 0);
  const costs = trades.reduce((s, t) => s + t.totalCostsUsd, 0);
  const net = trades.reduce((s, t) => s + t.netPnlUsd, 0);
  const gw = wins.reduce((s, t) => s + t.netPnlUsd, 0);
  const gl = Math.abs(losses.reduce((s, t) => s + t.netPnlUsd, 0));
  return {
    trades: trades.length,
    winRatePct: trades.length > 0 ? Number(((wins.length / trades.length) * 100).toFixed(2)) : 0,
    grossPnlUsd: Number(gross.toFixed(2)),
    totalCostsUsd: Number(costs.toFixed(2)),
    netPnlUsd: Number(net.toFixed(2)),
    expectancyUsd: trades.length > 0 ? Number((net / trades.length).toFixed(2)) : 0,
    profitFactor: gl > 0 ? Number((gw / gl).toFixed(3)) : gw > 0 ? null : 0,
  };
}

/**
 * Simple causal EMA-20/50 crossover benchmark (for comparison against baselines).
 */
export function runSimpleEmaCrossBaseline(
  candles: OhlcvCandle[],
  frame: CryptoIndicatorFrame,
  oneWayCostRate: number,
  startingCapital = 10_000
): { netPnlUsd: number; holdoutNetPnlUsd: number } {
  const closed = candles.filter((c) => c.closed !== false);
  const valEnd = Math.floor(closed.length * 0.8);
  let pos: { side: 'LONG' | 'SHORT'; entry: number; qty: number; splitHold: boolean; entryCost: number } | null = null;
  let total = 0;
  let hold = 0;
  for (let i = 56; i < closed.length; i++) {
    const e20 = frame.ema20[i - 1];
    const e50 = frame.ema50[i - 1];
    const p20 = frame.ema20[i - 2];
    const p50 = frame.ema50[i - 2];
    if (e20 === null || e50 === null || p20 === null || p50 === null) continue;
    const crossUp = p20 <= p50 && e20 > e50;
    const crossDn = p20 >= p50 && e20 < e50;
    if (crossUp || crossDn) {
      if (pos) {
        const diff = pos.side === 'LONG' ? closed[i].open - pos.entry : pos.entry - closed[i].open;
        const net = diff * pos.qty - pos.entryCost - pos.qty * closed[i].open * oneWayCostRate;
        total += net;
        if (pos.splitHold) hold += net;
        pos = null;
      }
      const notional = startingCapital * 0.35;
      const qty = notional / closed[i].open;
      pos = {
        side: crossUp ? 'LONG' : 'SHORT',
        entry: closed[i].open,
        qty,
        splitHold: i >= valEnd,
        entryCost: notional * oneWayCostRate,
      };
    }
  }
  if (pos) {
    const last = closed[closed.length - 1];
    const diff = pos.side === 'LONG' ? last.close - pos.entry : pos.entry - last.close;
    const net = diff * pos.qty - pos.entryCost - pos.qty * last.close * oneWayCostRate;
    total += net;
    if (pos.splitHold) hold += net;
  }
  return { netPnlUsd: Number(total.toFixed(2)), holdoutNetPnlUsd: Number(hold.toFixed(2)) };
}

export function runStrategyExperiment(opts: {
  candidate: StrategyCandidateDef;
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  btcCandles?: OhlcvCandle[];
  riskOverride?: Partial<ExperimentRiskConfig>;
  startingCapitalUsd?: number;
  startTimeMs?: number;
}): ExperimentResult {
  const closed = opts.candles.filter((c) => c.closed !== false);
  if (closed.length < 160) {
    throw new Error('At least 160 closed candles required for Phase 3 experimentation.');
  }

  const risk: ExperimentRiskConfig = {
    ...DEFAULT_EXPERIMENT_RISK,
    ...(opts.candidate.defaultRisk ?? {}),
    ...(opts.riskOverride ?? {}),
  };

  const startingCapital = opts.startingCapitalUsd ?? 10_000;
  const oneWayCostRate = (risk.takerFeeBps + risk.slippageBps + risk.spreadBps * 0.5) / 10_000;
  const roundTripCostBps = Number(((oneWayCostRate * 2) * 10_000).toFixed(1));
  const fundingPerBarRate = (risk.fundingRateBpsPer8h / 10_000) * barsTo8hFactor(opts.interval);

  const frame = buildCryptoIndicatorFrame(closed, 24);
  const btcMap = opts.btcCandles ? buildBtcContextMap(opts.btcCandles) : null;

  const trainEnd = Math.floor(closed.length * 0.6);
  const valEnd = Math.floor(closed.length * 0.8);
  const splitFor = (idx: number): 'TRAIN' | 'VALIDATION' | 'HOLDOUT' =>
    idx < trainEnd ? 'TRAIN' : idx < valEnd ? 'VALIDATION' : 'HOLDOUT';

  let equity = startingCapital;
  let peak = startingCapital;
  let lossStreak = 0;
  let cooldownUntilIdx = -1;
  let haltedByMaxDd = false;
  let currentDay = '';
  let dailyLossUsd = 0;

  const trades: ExperimentTrade[] = [];
  const equityCurve: ExperimentResult['equityCurve'] = [];

  let active: {
    side: 'LONG' | 'SHORT';
    split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
    setupId: string;
    regime: MarketRegime8;
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    notionalUsd: number;
    remainingQty: number;
    entryCostUsd: number;
    realizedGross: number;
    realizedExitCost: number;
    slPrice: number;
    tp1Price: number | null;
    tp2Price: number;
    partialTaken: boolean;
    peakPrice: number;
  } | null = null;

  const closeActive = (exitPrice: number, exitTime: number, exitIdx: number, reason: ExperimentTrade['exitReason']) => {
    if (!active) return;
    const rawDiff = active.side === 'LONG' ? exitPrice - active.entryPrice : active.entryPrice - exitPrice;
    const legGross = rawDiff * active.remainingQty;
    const legExitCost = active.remainingQty * exitPrice * oneWayCostRate;
    const barsHeld = Math.max(1, exitIdx - active.entryIdx);
    const fundingCostUsd = active.notionalUsd * fundingPerBarRate * barsHeld;
    const grossPnlUsd = active.realizedGross + legGross;
    const feesAndSlippageUsd = active.entryCostUsd + active.realizedExitCost + legExitCost;
    const totalCostsUsd = feesAndSlippageUsd + fundingCostUsd;
    const netPnlUsd = grossPnlUsd - totalCostsUsd;

    equity += netPnlUsd;
    if (equity > peak) peak = equity;
    if (netPnlUsd < 0) {
      dailyLossUsd += Math.abs(netPnlUsd);
      lossStreak++;
      if (risk.cooldownBarsAfterLoss > 0) {
        cooldownUntilIdx = exitIdx + risk.cooldownBarsAfterLoss;
      }
      if (risk.maxConsecutiveLossesPause > 0 && lossStreak >= risk.maxConsecutiveLossesPause) {
        cooldownUntilIdx = Math.max(cooldownUntilIdx, exitIdx + Math.max(12, risk.cooldownBarsAfterLoss * 2));
        lossStreak = 0;
      }
    } else {
      lossStreak = 0;
    }

    trades.push({
      split: active.split,
      setupId: active.setupId,
      regime: active.regime,
      side: active.side,
      entryTime: active.entryTime,
      exitTime,
      entryPrice: active.entryPrice,
      exitPrice,
      notionalUsd: Number(active.notionalUsd.toFixed(2)),
      partialTaken: active.partialTaken,
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      feesAndSlippageUsd: Number(feesAndSlippageUsd.toFixed(4)),
      fundingCostUsd: Number(fundingCostUsd.toFixed(4)),
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      exitReason: reason,
      barsHeld,
    });
    active = null;
  };

  for (let i = 57; i < closed.length; i++) {
    const bar = closed[i];
    const barSplit = splitFor(i);
    const dayKey = new Date(bar.openTime).toISOString().slice(0, 10);
    if (dayKey !== currentDay) {
      currentDay = dayKey;
      dailyLossUsd = 0;
    }

    if (active) {
      if (active.side === 'LONG') {
        if (bar.high > active.peakPrice) active.peakPrice = bar.high;
        if (bar.low <= active.slPrice) {
          closeActive(active.slPrice, bar.openTime, i, active.partialTaken && risk.trailingStopEnabled ? 'TRAILING_STOP' : 'STOP_LOSS');
        } else if (risk.partialExitEnabled && active.tp1Price !== null && !active.partialTaken && bar.high >= active.tp1Price) {
          const sellQty = active.remainingQty * 0.5;
          active.realizedGross += (active.tp1Price - active.entryPrice) * sellQty;
          active.realizedExitCost += sellQty * active.tp1Price * oneWayCostRate;
          active.remainingQty -= sellQty;
          active.partialTaken = true;
          active.slPrice = Math.max(active.slPrice, active.entryPrice * 1.0012);
        }
        if (active && bar.high >= active.tp2Price) {
          closeActive(active.tp2Price, bar.openTime, i, 'TAKE_PROFIT');
        } else if (active && active.partialTaken && risk.trailingStopEnabled) {
          const atr = frame.atr14[i - 1] ?? active.entryPrice * 0.01;
          active.slPrice = Math.max(active.slPrice, active.peakPrice - atr * risk.atrTrailMult);
        }
      } else {
        if (bar.low < active.peakPrice) active.peakPrice = bar.low;
        if (bar.high >= active.slPrice) {
          closeActive(active.slPrice, bar.openTime, i, active.partialTaken && risk.trailingStopEnabled ? 'TRAILING_STOP' : 'STOP_LOSS');
        } else if (risk.partialExitEnabled && active.tp1Price !== null && !active.partialTaken && bar.low <= active.tp1Price) {
          const sellQty = active.remainingQty * 0.5;
          active.realizedGross += (active.entryPrice - active.tp1Price) * sellQty;
          active.realizedExitCost += sellQty * active.tp1Price * oneWayCostRate;
          active.remainingQty -= sellQty;
          active.partialTaken = true;
          active.slPrice = Math.min(active.slPrice, active.entryPrice * 0.9988);
        }
        if (active && bar.low <= active.tp2Price) {
          closeActive(active.tp2Price, bar.openTime, i, 'TAKE_PROFIT');
        } else if (active && active.partialTaken && risk.trailingStopEnabled) {
          const atr = frame.atr14[i - 1] ?? active.entryPrice * 0.01;
          active.slPrice = Math.min(active.slPrice, active.peakPrice + atr * risk.atrTrailMult);
        }
      }

      if (active && i - active.entryIdx >= risk.maxHoldBars) {
        closeActive(bar.close, bar.openTime, i, 'MAX_HOLD');
      } else if (active && barSplit !== active.split) {
        closeActive(bar.open, bar.openTime, i, 'END_OF_SPLIT');
      }
    }

    const dailyLimitUsd = equity * (risk.dailyLossLimitPct / 100);
    const canEnter =
      !active &&
      bar.openTime >= (opts.startTimeMs ?? 0) &&
      !haltedByMaxDd &&
      equity > 100 &&
      i < closed.length - 1 &&
      i >= cooldownUntilIdx &&
      dailyLossUsd < dailyLimitUsd;

    if (canEnter) {
      const btcBias = btcMap?.get(closed[i - 1].openTime) ?? 'NEUTRAL';
      const sig = opts.candidate.evaluate(closed, frame, i - 1, btcBias);
      if (sig && ((sig.side === 'LONG' && risk.allowLong) || (sig.side === 'SHORT' && risk.allowShort))) {
        let effectiveRiskPct = risk.riskPerTradePct;
        if (risk.volatilityScaledSizing) {
          const atr = frame.atr14[i - 1];
          const atrBase = frame.atrBaseline[i - 1];
          if (atr && atrBase && atrBase > 0) {
            const ratio = atrBase / atr;
            effectiveRiskPct *= Math.max(0.5, Math.min(1.25, ratio));
          }
        }
        const notionalUsd = computeRiskBasedPositionUsd({
          equityUsd: equity,
          riskPerTradePct: effectiveRiskPct,
          stopDistancePct: sig.stopLossPct,
          maxLeverage: risk.maxLeverage,
          maxPositionPct: risk.maxPositionPct,
        });
        if (notionalUsd >= 25) {
          const entryPrice = bar.open;
          const qty = notionalUsd / entryPrice;
          const entryCostUsd = notionalUsd * oneWayCostRate;
          const slPrice = sig.side === 'LONG' ? entryPrice * (1 - sig.stopLossPct / 100) : entryPrice * (1 + sig.stopLossPct / 100);
          const tp1Price = sig.partialTpPct
            ? sig.side === 'LONG'
              ? entryPrice * (1 + sig.partialTpPct / 100)
              : entryPrice * (1 - sig.partialTpPct / 100)
            : null;
          const tp2Price = sig.side === 'LONG' ? entryPrice * (1 + sig.takeProfitPct / 100) : entryPrice * (1 - sig.takeProfitPct / 100);

          active = {
            side: sig.side,
            split: barSplit,
            setupId: sig.setupId,
            regime: sig.regime,
            entryIdx: i,
            entryTime: bar.openTime,
            entryPrice,
            notionalUsd,
            remainingQty: qty,
            entryCostUsd,
            realizedGross: 0,
            realizedExitCost: 0,
            slPrice,
            tp1Price,
            tp2Price,
            partialTaken: false,
            peakPrice: entryPrice,
          };
        }
      }
    }

    let mtm = equity;
    if (active) {
      const diff = active.side === 'LONG' ? bar.close - active.entryPrice : active.entryPrice - bar.close;
      mtm = equity + active.realizedGross + diff * active.remainingQty - active.entryCostUsd - active.realizedExitCost;
    }
    if (mtm > peak) peak = mtm;
    const ddPct = peak > 0 ? Math.max(0, ((peak - mtm) / peak) * 100) : 0;
    if (ddPct >= risk.maxDrawdownPct && risk.maxDrawdownPct > 0) {
      if (active) closeActive(bar.close, bar.openTime, i, 'STOP_LOSS');
      haltedByMaxDd = true;
    }
    equityCurve.push({ timestamp: bar.openTime, equityUsd: Number(mtm.toFixed(2)), drawdownPct: Number(ddPct.toFixed(3)), split: barSplit });
  }

  if (active) {
    const last = closed[closed.length - 1];
    closeActive(last.close, last.openTime, closed.length - 1, 'END_OF_SPLIT');
  }

  const barsPerYear = opts.interval === '4h' ? 2190 : opts.interval === '1d' ? 365 : 8760;
  const maxDdFor = (arr: Array<{ drawdownPct: number }>) => arr.reduce((m, p) => Math.max(m, p.drawdownPct), 0);

  const buildSplit = (split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT', startIdx: number, endIdx: number): ExperimentSplitStats => {
    const st = trades.filter((t) => t.split === split);
    const gross = st.reduce((s, t) => s + t.grossPnlUsd, 0);
    const funding = st.reduce((s, t) => s + t.fundingCostUsd, 0);
    const totalCosts = st.reduce((s, t) => s + t.totalCostsUsd, 0);
    const stats = computeTradeStats(st.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve.filter((p) => p.split === split)), totalCosts, barsPerYear);
    return {
      split,
      bars: Math.max(0, endIdx - startIdx),
      startIso: new Date(closed[startIdx]?.openTime ?? 0).toISOString().slice(0, 10),
      endIso: new Date(closed[Math.max(startIdx, endIdx - 1)]?.openTime ?? 0).toISOString().slice(0, 10),
      ...stats,
      grossPnlUsd: Number(gross.toFixed(2)),
      fundingCostUsd: Number(funding.toFixed(2)),
      costDragPctOfGross: gross > 1e-6 ? Number(((totalCosts / gross) * 100).toFixed(1)) : null,
    };
  };

  const trainSplit = buildSplit('TRAIN', 0, trainEnd);
  const valSplit = buildSplit('VALIDATION', trainEnd, valEnd);
  const holdSplit = buildSplit('HOLDOUT', valEnd, closed.length);

  const allGross = trades.reduce((s, t) => s + t.grossPnlUsd, 0);
  const allFunding = trades.reduce((s, t) => s + t.fundingCostUsd, 0);
  const allCosts = trades.reduce((s, t) => s + t.totalCostsUsd, 0);
  const overallCore = computeTradeStats(trades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve), allCosts, barsPerYear);

  // Rolling 4-fold walk-forward
  const wfWindows: ExperimentResult['walkForward'] = [];
  const winSize = Math.floor((closed.length - 57) / 4);
  if (winSize >= 25) {
    for (let w = 0; w < 4; w++) {
      const startIdx = 57 + w * winSize;
      const endIdx = w === 3 ? closed.length - 1 : Math.min(closed.length - 1, startIdx + winSize - 1);
      const tStart = closed[startIdx].openTime;
      const tEnd = closed[endIdx].openTime;
      const wt = trades.filter((t) => t.entryTime >= tStart && t.entryTime <= tEnd);
      const wc = equityCurve.filter((p) => p.timestamp >= tStart && p.timestamp <= tEnd);
      const ws = computeTradeStats(wt.map((t) => t.netPnlUsd), startingCapital, maxDdFor(wc), wt.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear);
      wfWindows.push({
        window: w + 1,
        startIso: new Date(tStart).toISOString().slice(0, 10),
        endIso: new Date(tEnd).toISOString().slice(0, 10),
        trades: ws.trades,
        winRatePct: ws.winRatePct,
        netPnlUsd: ws.netPnlUsd,
        profitFactor: ws.profitFactor,
        maxDrawdownPct: ws.maxDrawdownPct,
      });
    }
  }

  const groupStats = (keyFn: (t: ExperimentTrade) => string) => {
    const map: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }> = {};
    const buckets = new Map<string, number[]>();
    for (const t of trades) {
      const k = keyFn(t);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k)!.push(t.netPnlUsd);
    }
    for (const [k, pnls] of buckets.entries()) {
      const wins = pnls.filter((p) => p > 0).length;
      const net = pnls.reduce((a, b) => a + b, 0);
      map[k] = {
        trades: pnls.length,
        winRatePct: Number(((wins / pnls.length) * 100).toFixed(1)),
        netPnlUsd: Number(net.toFixed(2)),
        expectancyUsd: Number((net / pnls.length).toFixed(2)),
      };
    }
    return map;
  };

  // Calendar-month returns use month-opening and month-ending marked-to-market equity.
  // This correctly compounds returns and includes open-position P&L at each month end.
  const monthTradeBuckets = new Map<string, { trades: number; net: number }>();
  for (const t of trades) {
    const month = new Date(t.exitTime).toISOString().slice(0, 7);
    const bucket = monthTradeBuckets.get(month) ?? { trades: 0, net: 0 };
    bucket.trades++;
    bucket.net += t.netPnlUsd;
    monthTradeBuckets.set(month, bucket);
  }

  const monthEquityBuckets = new Map<string, { start: number; end: number }>();
  let previousEquity = startingCapital;
  for (const point of equityCurve) {
    const month = new Date(point.timestamp).toISOString().slice(0, 7);
    const bucket = monthEquityBuckets.get(month);
    if (!bucket) {
      monthEquityBuckets.set(month, { start: previousEquity, end: point.equityUsd });
    } else {
      bucket.end = point.equityUsd;
    }
    previousEquity = point.equityUsd;
  }

  const monthlyReturns = [...monthEquityBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, equity]) => {
      const realized = monthTradeBuckets.get(month) ?? { trades: 0, net: 0 };
      return {
        month,
        trades: realized.trades,
        netPnlUsd: Number(realized.net.toFixed(2)),
        startingEquityUsd: Number(equity.start.toFixed(2)),
        endingEquityUsd: Number(equity.end.toFixed(2)),
        returnPct: equity.start > 0
          ? Number((((equity.end - equity.start) / equity.start) * 100).toFixed(2))
          : 0,
      };
    });

  const emaBase = runSimpleEmaCrossBaseline(closed, frame, oneWayCostRate, startingCapital);
  const bhPct = ((closed[closed.length - 1].close / closed[0].close) - 1) * 100;
  const bhHoldPct = ((closed[closed.length - 1].close / closed[valEnd].open) - 1) * 100;

  const pnls = trades.map((t) => t.netPnlUsd);
  let bootstrapRisk: ExperimentResult['bootstrapRisk'] = { ok: false, error: 'At least 2 trades required.' };
  let blockBootstrapRisk: ExperimentResult['blockBootstrapRisk'] = { ok: false, error: 'At least 2 trades required.' };
  if (pnls.length >= 2) {
    try {
      bootstrapRisk = runMonteCarloRisk({ tradePnlsUsd: pnls, startingEquity: startingCapital, simulations: 1000, resamplingMethod: 'iid', seed: 42 });
    } catch (e) {
      bootstrapRisk = { ok: false, error: e instanceof Error ? e.message : 'IID bootstrap failed' };
    }
    try {
      blockBootstrapRisk = runMonteCarloRisk({ tradePnlsUsd: pnls, startingEquity: startingCapital, simulations: 1000, resamplingMethod: 'moving-block', seed: 42 });
    } catch (e) {
      blockBootstrapRisk = { ok: false, error: e instanceof Error ? e.message : 'Block bootstrap failed' };
    }
  }

  // Strict promotion eligibility check (never promotes negative-OOS or statistically tiny results)
  const promotionEligible =
    !opts.candidate.isBaseline &&
    holdSplit.expectancyUsd > 0 &&
    holdSplit.trades >= 5 &&
    overallCore.expectancyUsd > 0 &&
    overallCore.maxDrawdownPct <= 12;
  const promotionReason = opts.candidate.isBaseline
    ? 'Baseline reference strategy.'
    : holdSplit.trades < 5
      ? `Insufficient holdout sample (${holdSplit.trades} trades < 5).`
      : holdSplit.expectancyUsd <= 0
        ? `Negative or zero out-of-sample expectancy ($${holdSplit.expectancyUsd.toFixed(2)}/trade).`
        : overallCore.expectancyUsd <= 0
          ? `Negative overall expectancy ($${overallCore.expectancyUsd.toFixed(2)}/trade).`
          : overallCore.maxDrawdownPct > 12
            ? `Overall max drawdown (${overallCore.maxDrawdownPct.toFixed(2)}%) exceeds 12% limit.`
            : `Positive OOS expectancy ($${holdSplit.expectancyUsd.toFixed(2)}/trade) and controlled DD (${overallCore.maxDrawdownPct.toFixed(2)}%). Requires explicit user approval.`;

  return {
    id: `exp-${opts.candidate.id}-${opts.symbol}-${opts.interval}-${Date.now()}`,
    engine: opts.candidate.engine,
    strategyId: opts.candidate.id,
    strategyName: opts.candidate.name,
    version: opts.candidate.version,
    isBaseline: opts.candidate.isBaseline,
    symbol: opts.symbol,
    interval: opts.interval,
    candleCount: closed.length,
    startingCapitalUsd: startingCapital,
    roundTripCostBps,
    fundingRateBpsPer8h: risk.fundingRateBpsPer8h,
    riskConfig: risk,
    ranAt: new Date().toISOString(),
    splits: {
      train: trainSplit,
      validation: valSplit,
      holdout: holdSplit,
    },
    overall: {
      ...overallCore,
      grossPnlUsd: Number(allGross.toFixed(2)),
      fundingCostUsd: Number(allFunding.toFixed(2)),
      costDragPctOfGross: allGross > 1e-6 ? Number(((allCosts / allGross) * 100).toFixed(1)) : null,
    },
    byDirection: {
      long: calcDirection(trades.filter((t) => t.side === 'LONG')),
      short: calcDirection(trades.filter((t) => t.side === 'SHORT')),
      holdoutLong: calcDirection(trades.filter((t) => t.side === 'LONG' && t.split === 'HOLDOUT')),
      holdoutShort: calcDirection(trades.filter((t) => t.side === 'SHORT' && t.split === 'HOLDOUT')),
    },
    byRegime: groupStats((t) => t.regime),
    bySetup: groupStats((t) => t.setupId),
    monthlyReturns,
    walkForward: wfWindows,
    baselines: {
      buyAndHoldReturnPct: Number(bhPct.toFixed(2)),
      holdoutBuyAndHoldReturnPct: Number(bhHoldPct.toFixed(2)),
      emaCrossNetPnlUsd: emaBase.netPnlUsd,
      emaCrossHoldoutNetPnlUsd: emaBase.holdoutNetPnlUsd,
    },
    bootstrapRisk,
    blockBootstrapRisk,
    equityCurve: equityCurve.slice(-400),
    trades: trades.slice(-200),
    promotionEligible,
    promotionReason,
  };
}
