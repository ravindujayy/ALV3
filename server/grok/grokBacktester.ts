import { runMonteCarloRisk, type MonteCarloRiskReport } from '../ai/monteCarloRisk.ts';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import {
  computeGrokSignals,
  getGrokRuleByStrategyId,
  type EpistemicCategory,
  type GrokExecutableStrategyId,
} from './grokRules.ts';

export interface GrokBacktestTrade {
  id: string;
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  grossPnlUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'OPPOSITE_SIGNAL' | 'MAX_HOLD' | 'END_OF_SPLIT';
  barsHeld: number;
}

export interface GrokSplitMetrics {
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  bars: number;
  startIso: string;
  endIso: string;
  trades: number;
  winRatePct: number;
  netPnlUsd: number;
  returnPct: number;
  totalCostsUsd: number;
  maxDrawdownPct: number;
  profitFactor: number | null;
  sharpeRatio: number;
}

export interface GrokBacktestReport {
  id: string;
  strategyId: GrokExecutableStrategyId;
  strategyName: string;
  epistemicCategory: EpistemicCategory;
  symbol: string;
  interval: MarketInterval;
  startingCapitalUsd: number;
  positionPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  holdoutRangeKey: string;
  holdoutPreviouslyConsumed: boolean;
  ranAt: string;
  candleCount: number;
  splits: {
    train: GrokSplitMetrics;
    validation: GrokSplitMetrics;
    holdout: GrokSplitMetrics;
  };
  overall: {
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    returnPct: number;
    totalCostsUsd: number;
    maxDrawdownPct: number;
    profitFactor: number | null;
  };
  bootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  blockBootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number; split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT' }>;
  trades: GrokBacktestTrade[];
}

export interface GrokBacktestOptions {
  strategyId: GrokExecutableStrategyId;
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  startingCapitalUsd?: number;
  positionPct?: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  takerFeeBps?: number;
  slippageBps?: number;
  spreadBps?: number;
  maxHoldBars?: number;
  holdoutPreviouslyConsumed?: boolean;
}

function summarizeSplit(
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT',
  candles: OhlcvCandle[],
  trades: GrokBacktestTrade[],
  startingCapital: number,
  equitySlice: Array<{ equityUsd: number; drawdownPct: number }>
): GrokSplitMetrics {
  const startIso = candles[0] ? new Date(candles[0].openTime).toISOString() : '';
  const endIso = candles[candles.length - 1]
    ? new Date(candles[candles.length - 1].openTime).toISOString()
    : '';
  const netPnlUsd = trades.reduce((a, t) => a + t.netPnlUsd, 0);
  const totalCostsUsd = trades.reduce((a, t) => a + t.totalCostsUsd, 0);
  const wins = trades.filter((t) => t.netPnlUsd > 0);
  const losses = trades.filter((t) => t.netPnlUsd < 0);
  const grossWin = wins.reduce((a, t) => a + t.netPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.netPnlUsd, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0;
  const maxDrawdownPct = equitySlice.reduce((m, p) => Math.max(m, p.drawdownPct), 0);

  let sharpeRatio = 0;
  if (trades.length >= 2) {
    const rets = trades.map((t) => t.netPnlUsd / Math.max(1, startingCapital));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (trades.length - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-12) sharpeRatio = (mean / std) * Math.sqrt(trades.length);
  }

  return {
    split,
    bars: candles.length,
    startIso,
    endIso,
    trades: trades.length,
    winRatePct: trades.length > 0 ? (wins.length / trades.length) * 100 : 0,
    netPnlUsd: Number(netPnlUsd.toFixed(4)),
    returnPct: Number(((netPnlUsd / Math.max(1, startingCapital)) * 100).toFixed(4)),
    totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
    profitFactor: profitFactor !== null ? Number(profitFactor.toFixed(3)) : null,
    sharpeRatio: Number(sharpeRatio.toFixed(3)),
  };
}

/**
 * Causal, cost-adjusted, 60/20/20 Train/Validation/Holdout backtester for Grok Bot.
 * Signal generated at closed bar i fills at bar i+1 open.
 */
export function runGrokBacktest(opts: GrokBacktestOptions): GrokBacktestReport {
  const closed = opts.candles.filter((c) => c.closed !== false);
  if (closed.length < 100) {
    throw new Error('At least 100 closed crypto candles are required for a Train/Validation/Holdout replay.');
  }

  const rule = getGrokRuleByStrategyId(opts.strategyId);
  const startingCapital = opts.startingCapitalUsd ?? 10_000;
  const positionPct = opts.positionPct ?? 20;
  const stopLossPct = opts.stopLossPct ?? rule.defaultStopLossPct ?? 2.2;
  const takeProfitPct = opts.takeProfitPct ?? rule.defaultTakeProfitPct ?? 4.2;
  const takerFeeBps = opts.takerFeeBps ?? 6;
  const slippageBps = opts.slippageBps ?? 4;
  const spreadBps = opts.spreadBps ?? 2;
  const maxHoldBars = opts.maxHoldBars ?? (opts.strategyId === 'grok_200dma_rsi10' ? 10 : 48);
  const oneWayCostRate = (takerFeeBps + slippageBps + spreadBps * 0.5) / 10_000;

  const trainEnd = Math.floor(closed.length * 0.6);
  const valEnd = Math.floor(closed.length * 0.8);
  const splitFor = (idx: number): 'TRAIN' | 'VALIDATION' | 'HOLDOUT' =>
    idx < trainEnd ? 'TRAIN' : idx < valEnd ? 'VALIDATION' : 'HOLDOUT';

  const signals = computeGrokSignals(opts.strategyId, closed);
  const atr14: Array<number | null> = new Array(closed.length).fill(null);
  if (opts.strategyId === 'grok_atr_ema200') {
    const tr = closed.map((c, i) => i === 0 ? c.high - c.low : Math.max(c.high - c.low, Math.abs(c.high - closed[i - 1].close), Math.abs(c.low - closed[i - 1].close)));
    let rolling = 0;
    for (let i = 0; i < tr.length; i++) { rolling += tr[i]; if (i >= 14) rolling -= tr[i - 14]; if (i >= 13) atr14[i] = rolling / 14; }
  }
  const trades: GrokBacktestTrade[] = [];
  const equityCurve: GrokBacktestReport['equityCurve'] = [];

  let equity = startingCapital;
  let peak = startingCapital;
  let active: {
    side: 'LONG' | 'SHORT';
    split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    notionalUsd: number;
    qty: number;
    entryCostUsd: number;
    slPrice: number;
    tpPrice: number;
  } | null = null;

  const closeActive = (
    exitPrice: number,
    exitTime: number,
    exitIdx: number,
    reason: GrokBacktestTrade['exitReason']
  ) => {
    if (!active) return;
    const rawDiff =
      active.side === 'LONG' ? exitPrice - active.entryPrice : active.entryPrice - exitPrice;
    const grossPnlUsd = rawDiff * active.qty;
    const exitCostUsd = active.qty * exitPrice * oneWayCostRate;
    const totalCostsUsd = active.entryCostUsd + exitCostUsd;
    const netPnlUsd = grossPnlUsd - totalCostsUsd;
    equity += netPnlUsd;
    if (equity > peak) peak = equity;

    trades.push({
      id: `grok-bt-${trades.length + 1}`,
      split: active.split,
      side: active.side,
      entryTime: active.entryTime,
      exitTime,
      entryPrice: active.entryPrice,
      exitPrice,
      notionalUsd: Number(active.notionalUsd.toFixed(2)),
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      exitReason: reason,
      barsHeld: exitIdx - active.entryIdx,
    });
    active = null;
  };

  for (let i = 1; i < closed.length; i++) {
    const bar = closed[i];
    const barSplit = splitFor(i);

    if (active) {
      const held = i - active.entryIdx;
      // The baseline 200-DMA + RSI(10) study exits on RSI recovery or its
      // 10-bar timeout. Do not silently add fixed SL/TP to its research replay.
      if (opts.strategyId !== 'grok_200dma_rsi10') {
        if (active.side === 'LONG') {
          if (bar.low <= active.slPrice) {
            closeActive(active.slPrice, bar.openTime, i, 'STOP_LOSS');
          } else if (bar.high >= active.tpPrice) {
            closeActive(active.tpPrice, bar.openTime, i, 'TAKE_PROFIT');
          }
        } else {
          if (bar.high >= active.slPrice) {
            closeActive(active.slPrice, bar.openTime, i, 'STOP_LOSS');
          } else if (bar.low <= active.tpPrice) {
            closeActive(active.tpPrice, bar.openTime, i, 'TAKE_PROFIT');
          }
        }
      }

      if (active && held >= maxHoldBars) {
        closeActive(bar.close, bar.openTime, i, 'MAX_HOLD');
      } else if (active && barSplit !== active.split) {
        // Strictly close at split boundaries so holdout never bleeds from validation
        closeActive(bar.open, bar.openTime, i, 'END_OF_SPLIT');
      } else if (active && signals[i - 1] && signals[i - 1] !== active.side) {
        closeActive(bar.open, bar.openTime, i, 'OPPOSITE_SIGNAL');
      }
    }

    // Open strictly from previous closed bar signal at current bar open
    const sig = signals[i - 1];
    if (!active && sig && !(opts.strategyId === 'grok_200dma_rsi10' && sig === 'SHORT') && equity > 100 && i < closed.length - 1) {
      const entryPrice = bar.open;
      const signalAtr = atr14[i - 1];
      const atrStopDistance = opts.strategyId === 'grok_atr_ema200' && signalAtr !== null ? signalAtr * 2 : entryPrice * (stopLossPct / 100);
      const riskBudgetUsd = opts.strategyId === 'grok_atr_ema200' ? equity * 0.005 : equity * (positionPct / 100) * (stopLossPct / 100);
      const riskSizedNotional = riskBudgetUsd / Math.max(atrStopDistance / entryPrice, 0.0001);
      const notionalUsd = Math.max(25, Math.min(equity * (positionPct / 100), opts.strategyId === 'grok_atr_ema200' ? riskSizedNotional : equity * (positionPct / 100)));
      const qty = notionalUsd / entryPrice;
      const entryCostUsd = notionalUsd * oneWayCostRate;
      const slPrice = sig === 'LONG' ? entryPrice - atrStopDistance : entryPrice + atrStopDistance;
      const tpPrice =
        sig === 'LONG'
          ? entryPrice * (1 + takeProfitPct / 100)
          : entryPrice * (1 - takeProfitPct / 100);

      active = {
        side: sig,
        split: barSplit,
        entryIdx: i,
        entryTime: bar.openTime,
        entryPrice,
        notionalUsd,
        qty,
        entryCostUsd,
        slPrice,
        tpPrice,
      };
    }

    // Mark-to-market equity snapshot
    let mtm = equity;
    if (active) {
      const diff =
        active.side === 'LONG' ? bar.close - active.entryPrice : active.entryPrice - bar.close;
      mtm = equity + diff * active.qty - active.entryCostUsd;
    }
    if (mtm > peak) peak = mtm;
    const ddPct = peak > 0 ? Math.max(0, ((peak - mtm) / peak) * 100) : 0;
    equityCurve.push({
      timestamp: bar.openTime,
      equityUsd: Number(mtm.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(3)),
      split: barSplit,
    });
  }

  if (active) {
    const last = closed[closed.length - 1];
    closeActive(last.close, last.openTime, closed.length - 1, 'END_OF_SPLIT');
  }

  const trainCandles = closed.slice(0, trainEnd);
  const valCandles = closed.slice(trainEnd, valEnd);
  const holdCandles = closed.slice(valEnd);

  const trainTrades = trades.filter((t) => t.split === 'TRAIN');
  const valTrades = trades.filter((t) => t.split === 'VALIDATION');
  const holdTrades = trades.filter((t) => t.split === 'HOLDOUT');

  const trainEq = equityCurve.filter((p) => p.split === 'TRAIN');
  const valEq = equityCurve.filter((p) => p.split === 'VALIDATION');
  const holdEq = equityCurve.filter((p) => p.split === 'HOLDOUT');

  const overallNet = trades.reduce((a, t) => a + t.netPnlUsd, 0);
  const overallCosts = trades.reduce((a, t) => a + t.totalCostsUsd, 0);
  const wins = trades.filter((t) => t.netPnlUsd > 0);
  const grossWin = wins.reduce((a, t) => a + t.netPnlUsd, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.netPnlUsd < 0).reduce((a, t) => a + t.netPnlUsd, 0));
  const maxDd = equityCurve.reduce((m, p) => Math.max(m, p.drawdownPct), 0);

  const pnls = trades.map((t) => t.netPnlUsd);
  let bootstrapRisk: GrokBacktestReport['bootstrapRisk'];
  let blockBootstrapRisk: GrokBacktestReport['blockBootstrapRisk'];

  if (pnls.length >= 2) {
    try {
      bootstrapRisk = runMonteCarloRisk({
        tradePnlsUsd: pnls,
        startingEquity: startingCapital,
        simulations: 1000,
        resamplingMethod: 'iid',
        seed: 42,
      });
    } catch (e) {
      bootstrapRisk = { ok: false, error: e instanceof Error ? e.message : 'IID bootstrap failed' };
    }
    try {
      blockBootstrapRisk = runMonteCarloRisk({
        tradePnlsUsd: pnls,
        startingEquity: startingCapital,
        simulations: 1000,
        resamplingMethod: 'moving-block',
        seed: 42,
      });
    } catch (e) {
      blockBootstrapRisk = {
        ok: false,
        error: e instanceof Error ? e.message : 'Moving-block bootstrap failed',
      };
    }
  } else {
    bootstrapRisk = { ok: false, error: 'At least 2 completed trades required.' };
    blockBootstrapRisk = { ok: false, error: 'At least 2 completed trades required.' };
  }

  const holdoutRangeKey = `${opts.symbol}:${opts.interval}:${holdCandles[0]?.openTime ?? 0}-${holdCandles[holdCandles.length - 1]?.openTime ?? 0}`;

  return {
    id: `grok-bt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    strategyId: opts.strategyId,
    strategyName: rule.name,
    epistemicCategory: rule.category,
    symbol: opts.symbol,
    interval: opts.interval,
    startingCapitalUsd: startingCapital,
    positionPct,
    stopLossPct,
    takeProfitPct,
    takerFeeBps,
    slippageBps,
    spreadBps,
    holdoutRangeKey,
    holdoutPreviouslyConsumed: Boolean(opts.holdoutPreviouslyConsumed),
    ranAt: new Date().toISOString(),
    candleCount: closed.length,
    splits: {
      train: summarizeSplit('TRAIN', trainCandles, trainTrades, startingCapital, trainEq),
      validation: summarizeSplit('VALIDATION', valCandles, valTrades, startingCapital, valEq),
      holdout: summarizeSplit('HOLDOUT', holdCandles, holdTrades, startingCapital, holdEq),
    },
    overall: {
      trades: trades.length,
      winRatePct: trades.length > 0 ? Number(((wins.length / trades.length) * 100).toFixed(2)) : 0,
      netPnlUsd: Number(overallNet.toFixed(4)),
      returnPct: Number(((overallNet / startingCapital) * 100).toFixed(4)),
      totalCostsUsd: Number(overallCosts.toFixed(4)),
      maxDrawdownPct: Number(maxDd.toFixed(4)),
      profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(3)) : null,
    },
    bootstrapRisk,
    blockBootstrapRisk,
    equityCurve: equityCurve.slice(-400),
    trades: trades.slice(-150),
  };
}
