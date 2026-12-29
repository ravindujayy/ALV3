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

export type VibeSetupId =
  | 'trend_ema_adx'
  | 'momentum_macd_rsi'
  | 'breakout_donchian_vol'
  | 'pullback_ema_rsi'
  | 'mean_reversion_bb'
  | 'volatility_squeeze';

export interface VibeSetupSpec {
  id: VibeSetupId;
  name: string;
  family: 'TREND' | 'MOMENTUM' | 'BREAKOUT' | 'PULLBACK' | 'MEAN_REVERSION' | 'VOLATILITY';
  preferredRegimes: MarketRegime8[];
  sourceInspiration: string;
  summary: string;
}

export const VIBE_SETUP_SPECS: VibeSetupSpec[] = [
  {
    id: 'trend_ema_adx',
    name: 'EMA / ADX Trend-Following',
    family: 'TREND',
    preferredRegimes: ['STRONG_BULL', 'STRONG_BEAR', 'WEAK_BULL', 'WEAK_BEAR'],
    sourceInspiration: 'howtrader (MIT) / freqtrade trend-gate concept',
    summary: 'Joins established EMA(20)/EMA(50) trends confirmed by ADX >= 20, SuperTrend alignment, and normal+ volume.',
  },
  {
    id: 'momentum_macd_rsi',
    name: 'MACD + RSI Momentum',
    family: 'MOMENTUM',
    preferredRegimes: ['STRONG_BULL', 'STRONG_BEAR', 'WEAK_BULL', 'WEAK_BEAR'],
    sourceInspiration: 'je-suis-tm/quant-trading (Apache-2.0)',
    summary: 'Captures accelerating MACD histogram flips confirmed by RSI(14) mid-band control and volume >= 1.0x.',
  },
  {
    id: 'breakout_donchian_vol',
    name: 'Donchian Volume Breakout',
    family: 'BREAKOUT',
    preferredRegimes: ['STRONG_BULL', 'STRONG_BEAR', 'LOW_VOL', 'WEAK_BULL', 'WEAK_BEAR'],
    sourceInspiration: 'je-suis-tm/quant-trading breakout + ATR filter',
    summary: 'Breaks prior 24-bar high/low accompanied by ATR expansion and relative volume >= 1.25x.',
  },
  {
    id: 'pullback_ema_rsi',
    name: 'EMA-20 Pullback Entry',
    family: 'PULLBACK',
    preferredRegimes: ['STRONG_BULL', 'WEAK_BULL', 'STRONG_BEAR', 'WEAK_BEAR'],
    sourceInspiration: 'TradingAgents thesis confirmation / Vibe-Trading',
    summary: 'Buys disciplined pullbacks into EMA(20) while close holds above EMA(50) and RSI recovers upward (mirror for shorts).',
  },
  {
    id: 'mean_reversion_bb',
    name: 'Bollinger Range Reversion',
    family: 'MEAN_REVERSION',
    preferredRegimes: ['SIDEWAYS', 'LOW_VOL'],
    sourceInspiration: 'je-suis-tm/quant-trading BB/RSI reversion',
    summary: 'Fades extremes outside Bollinger Bands (%B <= 0.05 or >= 0.95) strictly inside low-ADX ranging markets.',
  },
  {
    id: 'volatility_squeeze',
    name: 'Volatility Squeeze Release',
    family: 'VOLATILITY',
    preferredRegimes: ['LOW_VOL', 'SIDEWAYS', 'WEAK_BULL', 'WEAK_BEAR'],
    sourceInspiration: 'Riskfolio-Lib vol regime awareness + channel release',
    summary: 'Triggers when compressed Bollinger width expands alongside directional candle close and volume spike.',
  },
];

export interface VibeUnifiedSignal {
  setupId: VibeSetupId;
  side: 'LONG' | 'SHORT';
  regime: MarketRegime8;
  stopLossPct: number;
  takeProfitPct: number;
  partialTpPct: number;
  confidence: number;
  entryReason: string;
  invalidation: string;
}

export interface VibeUnifiedConfig {
  executionMode: 'ANALYSIS' | 'PAPER' | 'LIVE';
  symbols: string[];
  interval: MarketInterval;
  enabledSetups: Record<VibeSetupId, boolean>;
  allowLong: boolean;
  allowShort: boolean;
  regimeFilterEnabled: boolean;
  btcContextFilterEnabled: boolean;
  riskPerTradePct: number;
  dailyLossLimitPct: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  maxLeverage: number;
  atrStopMultiplier: number;
  rewardRiskTarget: number;
  partialExitEnabled: boolean;
  trailingStopEnabled: boolean;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  maxHoldBars: number;
}

export const DEFAULT_VIBE_UNIFIED_CONFIG: VibeUnifiedConfig = {
  executionMode: 'PAPER',
  symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
  interval: '1h',
  enabledSetups: {
    trend_ema_adx: true,
    momentum_macd_rsi: true,
    breakout_donchian_vol: true,
    pullback_ema_rsi: true,
    mean_reversion_bb: true,
    volatility_squeeze: true,
  },
  allowLong: true,
  allowShort: true,
  regimeFilterEnabled: true,
  btcContextFilterEnabled: true,
  riskPerTradePct: 0.5,
  dailyLossLimitPct: 1.5,
  maxDrawdownPct: 10,
  maxOpenPositions: 3,
  maxLeverage: 1,
  atrStopMultiplier: 1.8,
  rewardRiskTarget: 2.2,
  partialExitEnabled: true,
  trailingStopEnabled: true,
  takerFeeBps: 6,
  slippageBps: 4,
  spreadBps: 2,
  maxHoldBars: 48,
};

function clampPct(val: number, min = 0.5, max = 15): number {
  return Math.max(min, Math.min(max, val));
}

export function evaluateVibeBarSignal(
  candles: OhlcvCandle[],
  frame: CryptoIndicatorFrame,
  i: number,
  config: VibeUnifiedConfig,
  onlySetup?: VibeSetupId,
  btcBias: 'BULL' | 'BEAR' | 'NEUTRAL' = 'NEUTRAL'
): VibeUnifiedSignal | null {
  if (i < 56 || i >= candles.length) return null;
  const c = candles[i];
  const prev = candles[i - 1];
  const regime = frame.regimes[i];
  if (config.regimeFilterEnabled && regime === 'UNCERTAIN' && !onlySetup) return null;
  if (config.regimeFilterEnabled && regime === 'HIGH_VOL' && !onlySetup) return null;

  const atr = frame.atr14[i];
  const e20 = frame.ema20[i];
  const e50 = frame.ema50[i];
  const e20Prev = frame.ema20[i - 1];
  const e50Prev = frame.ema50[i - 1];
  const rsi = frame.rsi14[i];
  const rsiPrev = frame.rsi14[i - 1];
  const adx = frame.adx14[i];
  const hist = frame.macdHist[i];
  const histPrev = frame.macdHist[i - 1];
  const relVol = frame.relVol[i] ?? 0;
  const pctB = frame.bbPctB[i];
  const bbW = frame.bbWidthPct[i];
  const bbWAvg = frame.bbWidthAvg[i];
  const priorHi = frame.priorHigh24[i];
  const priorLo = frame.priorLow24[i];
  const stDir = frame.supertrendDir[i];

  if (atr === null || c.close <= 0) return null;
  const rawStopPct = ((atr * config.atrStopMultiplier) / c.close) * 100;
  const stopLossPct = clampPct(rawStopPct, 0.7, 7.5);
  const takeProfitPct = clampPct(stopLossPct * config.rewardRiskTarget, 1.2, 18);
  const partialTpPct = clampPct(stopLossPct * 1.15, 0.8, takeProfitPct * 0.75);

  const allow = (id: VibeSetupId) => {
    if (onlySetup) return id === onlySetup;
    return config.enabledSetups[id];
  };

  const acceptSide = (side: 'LONG' | 'SHORT'): boolean => {
    if (side === 'LONG' && !config.allowLong) return false;
    if (side === 'SHORT' && !config.allowShort) return false;
    if (!onlySetup && config.btcContextFilterEnabled) {
      if (side === 'LONG' && btcBias === 'BEAR') return false;
      if (side === 'SHORT' && btcBias === 'BULL') return false;
    }
    return true;
  };

  const inRegime = (allowed: MarketRegime8[]) => !config.regimeFilterEnabled || Boolean(onlySetup) || allowed.includes(regime);

  // 1. EMA / ADX Trend-Following
  if (allow('trend_ema_adx') && inRegime(['STRONG_BULL', 'STRONG_BEAR', 'WEAK_BULL', 'WEAK_BEAR'])) {
    if (e20 !== null && e50 !== null && e20Prev !== null && e50Prev !== null && adx !== null && rsi !== null) {
      const longOk =
        e20 > e50 &&
        c.close > e20 &&
        stDir === 1 &&
        adx >= 20 &&
        rsi > 50 &&
        rsi < 72 &&
        relVol >= 0.85 &&
        (e20Prev <= e50Prev || prev.close <= (frame.ema20[i - 1] ?? prev.close));
      const shortOk =
        e20 < e50 &&
        c.close < e20 &&
        stDir === -1 &&
        adx >= 20 &&
        rsi < 50 &&
        rsi > 28 &&
        relVol >= 0.85 &&
        (e20Prev >= e50Prev || prev.close >= (frame.ema20[i - 1] ?? prev.close));
      if (longOk && acceptSide('LONG')) {
        return {
          setupId: 'trend_ema_adx',
          side: 'LONG',
          regime,
          stopLossPct,
          takeProfitPct,
          partialTpPct,
          confidence: 0.72,
          entryReason: `EMA(20)>EMA(50), SuperTrend bullish, ADX ${adx.toFixed(1)}, relVol ${relVol.toFixed(2)}x.`,
          invalidation: 'Close below EMA(20) or stop-loss hit.',
        };
      }
      if (shortOk && acceptSide('SHORT')) {
        return {
          setupId: 'trend_ema_adx',
          side: 'SHORT',
          regime,
          stopLossPct,
          takeProfitPct,
          partialTpPct,
          confidence: 0.72,
          entryReason: `EMA(20)<EMA(50), SuperTrend bearish, ADX ${adx.toFixed(1)}, relVol ${relVol.toFixed(2)}x.`,
          invalidation: 'Close above EMA(20) or stop-loss hit.',
        };
      }
    }
  }

  // 2. Pullback Entry in Trend
  if (allow('pullback_ema_rsi') && inRegime(['STRONG_BULL', 'WEAK_BULL', 'STRONG_BEAR', 'WEAK_BEAR'])) {
    if (e20 !== null && e50 !== null && rsi !== null && rsiPrev !== null) {
      const longPullback =
        e20 > e50 && c.low <= e20 * 1.004 && c.close > e20 && rsiPrev <= 46 && rsi > rsiPrev && rsi < 65;
      const shortPullback =
        e20 < e50 && c.high >= e20 * 0.996 && c.close < e20 && rsiPrev >= 54 && rsi < rsiPrev && rsi > 35;
      if (longPullback && acceptSide('LONG')) {
        return {
          setupId: 'pullback_ema_rsi',
          side: 'LONG',
          regime,
          stopLossPct: clampPct(stopLossPct * 0.9, 0.65, 6.5),
          takeProfitPct,
          partialTpPct,
          confidence: 0.7,
          entryReason: `Pullback reclaim of EMA(20) above EMA(50) with RSI turning up (${rsi.toFixed(1)}).`,
          invalidation: 'Lose EMA(20)/EMA(50) support zone.',
        };
      }
      if (shortPullback && acceptSide('SHORT')) {
        return {
          setupId: 'pullback_ema_rsi',
          side: 'SHORT',
          regime,
          stopLossPct: clampPct(stopLossPct * 0.9, 0.65, 6.5),
          takeProfitPct,
          partialTpPct,
          confidence: 0.7,
          entryReason: `Pullback rejection at EMA(20) below EMA(50) with RSI turning down (${rsi.toFixed(1)}).`,
          invalidation: 'Reclaim above EMA(20)/EMA(50) resistance zone.',
        };
      }
    }
  }

  // 3. Donchian Volume Breakout
  if (allow('breakout_donchian_vol') && inRegime(['STRONG_BULL', 'STRONG_BEAR', 'LOW_VOL', 'WEAK_BULL', 'WEAK_BEAR'])) {
    if (priorHi !== null && priorLo !== null && relVol >= 1.2) {
      if (c.close > priorHi && acceptSide('LONG')) {
        return {
          setupId: 'breakout_donchian_vol',
          side: 'LONG',
          regime,
          stopLossPct,
          takeProfitPct: clampPct(takeProfitPct * 1.1, 1.5, 20),
          partialTpPct,
          confidence: 0.74,
          entryReason: `Close above prior 24-bar high (${priorHi.toFixed(2)}) with ${relVol.toFixed(2)}x relative volume.`,
          invalidation: 'Failed breakout falling back below prior high.',
        };
      }
      if (c.close < priorLo && acceptSide('SHORT')) {
        return {
          setupId: 'breakout_donchian_vol',
          side: 'SHORT',
          regime,
          stopLossPct,
          takeProfitPct: clampPct(takeProfitPct * 1.1, 1.5, 20),
          partialTpPct,
          confidence: 0.74,
          entryReason: `Close below prior 24-bar low (${priorLo.toFixed(2)}) with ${relVol.toFixed(2)}x relative volume.`,
          invalidation: 'Failed breakdown reclaiming prior low.',
        };
      }
    }
  }

  // 4. MACD + RSI Momentum
  if (allow('momentum_macd_rsi') && inRegime(['STRONG_BULL', 'STRONG_BEAR', 'WEAK_BULL', 'WEAK_BEAR'])) {
    if (hist !== null && histPrev !== null && rsi !== null && relVol >= 0.95) {
      if (histPrev <= 0 && hist > 0 && rsi > 48 && rsi < 70 && acceptSide('LONG')) {
        return {
          setupId: 'momentum_macd_rsi',
          side: 'LONG',
          regime,
          stopLossPct,
          takeProfitPct,
          partialTpPct,
          confidence: 0.66,
          entryReason: `MACD histogram crossed positive with RSI ${rsi.toFixed(1)} and volume ${relVol.toFixed(2)}x.`,
          invalidation: 'MACD histogram flips back negative.',
        };
      }
      if (histPrev >= 0 && hist < 0 && rsi < 52 && rsi > 30 && acceptSide('SHORT')) {
        return {
          setupId: 'momentum_macd_rsi',
          side: 'SHORT',
          regime,
          stopLossPct,
          takeProfitPct,
          partialTpPct,
          confidence: 0.66,
          entryReason: `MACD histogram crossed negative with RSI ${rsi.toFixed(1)} and volume ${relVol.toFixed(2)}x.`,
          invalidation: 'MACD histogram flips back positive.',
        };
      }
    }
  }

  // 5. Volatility Squeeze Release
  if (allow('volatility_squeeze') && inRegime(['LOW_VOL', 'SIDEWAYS', 'WEAK_BULL', 'WEAK_BEAR'])) {
    const prevBbW = frame.bbWidthPct[i - 1];
    if (
      bbW !== null &&
      prevBbW !== null &&
      bbWAvg !== null &&
      bbWAvg > 0 &&
      prevBbW <= bbWAvg * 0.85 &&
      bbW > prevBbW &&
      relVol >= 1.15 &&
      frame.bbMiddle[i] !== null
    ) {
      const mid = frame.bbMiddle[i] as number;
      if (c.close > mid && c.close > prev.high && acceptSide('LONG')) {
        return {
          setupId: 'volatility_squeeze',
          side: 'LONG',
          regime,
          stopLossPct,
          takeProfitPct,
          partialTpPct,
          confidence: 0.68,
          entryReason: `Bollinger squeeze releasing upward (width ${bbW.toFixed(2)}% vs avg ${bbWAvg.toFixed(2)}%).`,
          invalidation: 'Close back below Bollinger midline.',
        };
      }
      if (c.close < mid && c.close < prev.low && acceptSide('SHORT')) {
        return {
          setupId: 'volatility_squeeze',
          side: 'SHORT',
          regime,
          stopLossPct,
          takeProfitPct,
          partialTpPct,
          confidence: 0.68,
          entryReason: `Bollinger squeeze releasing downward (width ${bbW.toFixed(2)}% vs avg ${bbWAvg.toFixed(2)}%).`,
          invalidation: 'Close back above Bollinger midline.',
        };
      }
    }
  }

  // 6. Bollinger Range Mean-Reversion (strictly sideways / low-vol)
  if (allow('mean_reversion_bb') && inRegime(['SIDEWAYS', 'LOW_VOL'])) {
    if (pctB !== null && rsi !== null && (adx === null || adx < 22)) {
      if (pctB <= 0.06 && rsi <= 34 && acceptSide('LONG')) {
        return {
          setupId: 'mean_reversion_bb',
          side: 'LONG',
          regime,
          stopLossPct: clampPct(stopLossPct * 0.85, 0.65, 5.5),
          takeProfitPct: clampPct(stopLossPct * 1.5, 1.0, 9.0),
          partialTpPct: clampPct(stopLossPct * 0.9, 0.65, 5.5),
          confidence: 0.62,
          entryReason: `Range fade at lower Bollinger Band (%B ${pctB.toFixed(2)}, RSI ${rsi.toFixed(1)}).`,
          invalidation: 'ADX trend breakout below lower band.',
        };
      }
      if (pctB >= 0.94 && rsi >= 66 && acceptSide('SHORT')) {
        return {
          setupId: 'mean_reversion_bb',
          side: 'SHORT',
          regime,
          stopLossPct: clampPct(stopLossPct * 0.85, 0.65, 5.5),
          takeProfitPct: clampPct(stopLossPct * 1.5, 1.0, 9.0),
          partialTpPct: clampPct(stopLossPct * 0.9, 0.65, 5.5),
          confidence: 0.62,
          entryReason: `Range fade at upper Bollinger Band (%B ${pctB.toFixed(2)}, RSI ${rsi.toFixed(1)}).`,
          invalidation: 'ADX trend breakout above upper band.',
        };
      }
    }
  }

  return null;
}

export interface VibeBacktestTrade {
  id: string;
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  setupId: VibeSetupId;
  regime: MarketRegime8;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  partialTaken: boolean;
  grossPnlUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_STOP' | 'MAX_HOLD' | 'END_OF_SPLIT';
  entryReason: string;
  barsHeld: number;
}

export interface VibeUnifiedBacktestReport {
  id: string;
  engine: 'vibe_unified';
  symbol: string;
  interval: MarketInterval;
  candleCount: number;
  startingCapitalUsd: number;
  riskPerTradePct: number;
  ranAt: string;
  splits: {
    train: ReturnType<typeof computeTradeStats> & { bars: number; split: 'TRAIN' };
    validation: ReturnType<typeof computeTradeStats> & { bars: number; split: 'VALIDATION' };
    holdout: ReturnType<typeof computeTradeStats> & { bars: number; split: 'HOLDOUT' };
  };
  overall: ReturnType<typeof computeTradeStats>;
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
  bySetup: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  bootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  blockBootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number; split: string }>;
  trades: VibeBacktestTrade[];
}

export function runVibeUnifiedBacktest(opts: {
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  btcCandles?: OhlcvCandle[];
  config?: Partial<VibeUnifiedConfig>;
  startingCapitalUsd?: number;
  onlySetup?: VibeSetupId;
}): VibeUnifiedBacktestReport {
  const closed = opts.candles.filter((c) => c.closed !== false);
  if (closed.length < 120) {
    throw new Error('At least 120 closed candles are required for Vibe Unified backtesting.');
  }

  const config: VibeUnifiedConfig = {
    ...DEFAULT_VIBE_UNIFIED_CONFIG,
    ...(opts.config ?? {}),
    enabledSetups: {
      ...DEFAULT_VIBE_UNIFIED_CONFIG.enabledSetups,
      ...(opts.config?.enabledSetups ?? {}),
    },
  };

  const startingCapital = opts.startingCapitalUsd ?? 10_000;
  const oneWayCostRate = (config.takerFeeBps + config.slippageBps + config.spreadBps * 0.5) / 10_000;
  const frame = buildCryptoIndicatorFrame(closed, 24);
  const btcMap = opts.btcCandles ? buildBtcContextMap(opts.btcCandles) : null;

  const trainEnd = Math.floor(closed.length * 0.6);
  const valEnd = Math.floor(closed.length * 0.8);
  const splitFor = (idx: number): 'TRAIN' | 'VALIDATION' | 'HOLDOUT' =>
    idx < trainEnd ? 'TRAIN' : idx < valEnd ? 'VALIDATION' : 'HOLDOUT';

  let equity = startingCapital;
  let peak = startingCapital;
  const trades: VibeBacktestTrade[] = [];
  const equityCurve: VibeUnifiedBacktestReport['equityCurve'] = [];

  let active: {
    side: 'LONG' | 'SHORT';
    split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
    setupId: VibeSetupId;
    regime: MarketRegime8;
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    notionalUsd: number;
    remainingQty: number;
    initialQty: number;
    entryCostUsd: number;
    realizedGross: number;
    realizedExitCost: number;
    slPrice: number;
    tp1Price: number;
    tp2Price: number;
    partialTaken: boolean;
    peakPrice: number;
    entryReason: string;
  } | null = null;

  const closeActive = (exitPrice: number, exitTime: number, exitIdx: number, reason: VibeBacktestTrade['exitReason']) => {
    if (!active) return;
    const rawDiff = active.side === 'LONG' ? exitPrice - active.entryPrice : active.entryPrice - exitPrice;
    const legGross = rawDiff * active.remainingQty;
    const legExitCost = active.remainingQty * exitPrice * oneWayCostRate;
    const grossPnlUsd = active.realizedGross + legGross;
    const totalCostsUsd = active.entryCostUsd + active.realizedExitCost + legExitCost;
    const netPnlUsd = grossPnlUsd - totalCostsUsd;
    equity += netPnlUsd;
    if (equity > peak) peak = equity;

    trades.push({
      id: `vibe-bt-${trades.length + 1}`,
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
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      exitReason: reason,
      entryReason: active.entryReason,
      barsHeld: exitIdx - active.entryIdx,
    });
    active = null;
  };

  for (let i = 57; i < closed.length; i++) {
    const bar = closed[i];
    const barSplit = splitFor(i);

    if (active) {
      if (active.side === 'LONG') {
        if (bar.high > active.peakPrice) active.peakPrice = bar.high;
        if (bar.low <= active.slPrice) {
          closeActive(active.slPrice, bar.openTime, i, active.partialTaken && config.trailingStopEnabled ? 'TRAILING_STOP' : 'STOP_LOSS');
        } else if (config.partialExitEnabled && !active.partialTaken && bar.high >= active.tp1Price) {
          const sellQty = active.remainingQty * 0.5;
          active.realizedGross += (active.tp1Price - active.entryPrice) * sellQty;
          active.realizedExitCost += sellQty * active.tp1Price * oneWayCostRate;
          active.remainingQty -= sellQty;
          active.partialTaken = true;
          // Move stop to breakeven (+ tiny cost cushion) once TP1 hits
          active.slPrice = Math.max(active.slPrice, active.entryPrice * 1.0012);
        }
        if (active && bar.high >= active.tp2Price) {
          closeActive(active.tp2Price, bar.openTime, i, 'TAKE_PROFIT');
        } else if (active && active.partialTaken && config.trailingStopEnabled) {
          const atr = frame.atr14[i - 1] ?? active.entryPrice * 0.01;
          active.slPrice = Math.max(active.slPrice, active.peakPrice - atr * 1.6);
        }
      } else {
        if (bar.low < active.peakPrice) active.peakPrice = bar.low;
        if (bar.high >= active.slPrice) {
          closeActive(active.slPrice, bar.openTime, i, active.partialTaken && config.trailingStopEnabled ? 'TRAILING_STOP' : 'STOP_LOSS');
        } else if (config.partialExitEnabled && !active.partialTaken && bar.low <= active.tp1Price) {
          const sellQty = active.remainingQty * 0.5;
          active.realizedGross += (active.entryPrice - active.tp1Price) * sellQty;
          active.realizedExitCost += sellQty * active.tp1Price * oneWayCostRate;
          active.remainingQty -= sellQty;
          active.partialTaken = true;
          active.slPrice = Math.min(active.slPrice, active.entryPrice * 0.9988);
        }
        if (active && bar.low <= active.tp2Price) {
          closeActive(active.tp2Price, bar.openTime, i, 'TAKE_PROFIT');
        } else if (active && active.partialTaken && config.trailingStopEnabled) {
          const atr = frame.atr14[i - 1] ?? active.entryPrice * 0.01;
          active.slPrice = Math.min(active.slPrice, active.peakPrice + atr * 1.6);
        }
      }

      if (active && i - active.entryIdx >= config.maxHoldBars) {
        closeActive(bar.close, bar.openTime, i, 'MAX_HOLD');
      } else if (active && barSplit !== active.split) {
        closeActive(bar.open, bar.openTime, i, 'END_OF_SPLIT');
      }
    }

    // Strictly causal: evaluate signal on closed bar i-1, enter at bar i open
    if (!active && equity > 100 && i < closed.length - 1) {
      const btcBias = btcMap?.get(closed[i - 1].openTime) ?? 'NEUTRAL';
      const sig = evaluateVibeBarSignal(closed, frame, i - 1, config, opts.onlySetup, btcBias);
      if (sig) {
        const notionalUsd = computeRiskBasedPositionUsd({
          equityUsd: equity,
          riskPerTradePct: config.riskPerTradePct,
          stopDistancePct: sig.stopLossPct,
          maxLeverage: config.maxLeverage,
          maxPositionPct: 35,
        });
        if (notionalUsd >= 25) {
          const entryPrice = bar.open;
          const qty = notionalUsd / entryPrice;
          const entryCostUsd = notionalUsd * oneWayCostRate;
          const slPrice = sig.side === 'LONG' ? entryPrice * (1 - sig.stopLossPct / 100) : entryPrice * (1 + sig.stopLossPct / 100);
          const tp1Price = sig.side === 'LONG' ? entryPrice * (1 + sig.partialTpPct / 100) : entryPrice * (1 - sig.partialTpPct / 100);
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
            initialQty: qty,
            entryCostUsd,
            realizedGross: 0,
            realizedExitCost: 0,
            slPrice,
            tp1Price,
            tp2Price,
            partialTaken: false,
            peakPrice: entryPrice,
            entryReason: sig.entryReason,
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
    equityCurve.push({ timestamp: bar.openTime, equityUsd: Number(mtm.toFixed(2)), drawdownPct: Number(ddPct.toFixed(3)), split: barSplit });
  }

  if (active) {
    const last = closed[closed.length - 1];
    closeActive(last.close, last.openTime, closed.length - 1, 'END_OF_SPLIT');
  }

  const barsPerYear = opts.interval === '4h' ? 2190 : opts.interval === '1d' ? 365 : 8760;
  const maxDdFor = (arr: Array<{ drawdownPct: number }>) => arr.reduce((m, p) => Math.max(m, p.drawdownPct), 0);

  const trainTrades = trades.filter((t) => t.split === 'TRAIN');
  const valTrades = trades.filter((t) => t.split === 'VALIDATION');
  const holdTrades = trades.filter((t) => t.split === 'HOLDOUT');

  const overallStats = computeTradeStats(
    trades.map((t) => t.netPnlUsd),
    startingCapital,
    maxDdFor(equityCurve),
    trades.reduce((a, t) => a + t.totalCostsUsd, 0),
    barsPerYear
  );

  // Rolling 4-window Walk-Forward summary across timeline
  const wfWindows: VibeUnifiedBacktestReport['walkForward'] = [];
  const winSize = Math.floor((closed.length - 57) / 4);
  if (winSize >= 30) {
    for (let w = 0; w < 4; w++) {
      const startIdx = 57 + w * winSize;
      const endIdx = w === 3 ? closed.length - 1 : Math.min(closed.length - 1, startIdx + winSize - 1);
      const tStart = closed[startIdx].openTime;
      const tEnd = closed[endIdx].openTime;
      const wTrades = trades.filter((t) => t.entryTime >= tStart && t.entryTime <= tEnd);
      const wCurve = equityCurve.filter((p) => p.timestamp >= tStart && p.timestamp <= tEnd);
      const st = computeTradeStats(
        wTrades.map((t) => t.netPnlUsd),
        startingCapital,
        maxDdFor(wCurve),
        wTrades.reduce((a, t) => a + t.totalCostsUsd, 0),
        barsPerYear
      );
      wfWindows.push({
        window: w + 1,
        startIso: new Date(tStart).toISOString().slice(0, 10),
        endIso: new Date(tEnd).toISOString().slice(0, 10),
        trades: st.trades,
        winRatePct: st.winRatePct,
        netPnlUsd: st.netPnlUsd,
        profitFactor: st.profitFactor,
        maxDrawdownPct: st.maxDrawdownPct,
      });
    }
  }

  const groupStats = (keyFn: (t: VibeBacktestTrade) => string) => {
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

  const pnls = trades.map((t) => t.netPnlUsd);
  let bootstrapRisk: VibeUnifiedBacktestReport['bootstrapRisk'] = { ok: false, error: 'At least 2 trades required.' };
  let blockBootstrapRisk: VibeUnifiedBacktestReport['blockBootstrapRisk'] = { ok: false, error: 'At least 2 trades required.' };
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

  return {
    id: `vibe-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    engine: 'vibe_unified',
    symbol: opts.symbol,
    interval: opts.interval,
    candleCount: closed.length,
    startingCapitalUsd: startingCapital,
    riskPerTradePct: config.riskPerTradePct,
    ranAt: new Date().toISOString(),
    splits: {
      train: {
        split: 'TRAIN',
        bars: trainEnd,
        ...computeTradeStats(trainTrades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve.filter((p) => p.split === 'TRAIN')), trainTrades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear),
      },
      validation: {
        split: 'VALIDATION',
        bars: valEnd - trainEnd,
        ...computeTradeStats(valTrades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve.filter((p) => p.split === 'VALIDATION')), valTrades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear),
      },
      holdout: {
        split: 'HOLDOUT',
        bars: closed.length - valEnd,
        ...computeTradeStats(holdTrades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve.filter((p) => p.split === 'HOLDOUT')), holdTrades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear),
      },
    },
    overall: overallStats,
    walkForward: wfWindows,
    bySetup: groupStats((t) => t.setupId),
    byRegime: groupStats((t) => t.regime),
    bootstrapRisk,
    blockBootstrapRisk,
    equityCurve: equityCurve.slice(-400),
    trades: trades.slice(-150),
  };
}

export function evaluateVibeComponentsIndependently(opts: {
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  btcCandles?: OhlcvCandle[];
  config?: Partial<VibeUnifiedConfig>;
}) {
  return VIBE_SETUP_SPECS.map((spec) => {
    const r = runVibeUnifiedBacktest({
      symbol: opts.symbol,
      interval: opts.interval,
      candles: opts.candles,
      btcCandles: opts.btcCandles,
      config: opts.config,
      onlySetup: spec.id,
    });
    return {
      setupId: spec.id,
      name: spec.name,
      family: spec.family,
      overall: r.overall,
      holdout: r.splits.holdout,
    };
  });
}
